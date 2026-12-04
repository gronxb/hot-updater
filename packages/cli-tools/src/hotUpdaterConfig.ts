import fs from "fs/promises";
import path from "path";

import {
  parseSync,
  type BindingPattern,
  type BindingRestElement,
  type CallExpression,
  type ExportDefaultDeclaration,
  type Expression,
  type ObjectExpression,
  type ObjectProperty,
  type ObjectPropertyKind,
  type Program,
  type Span,
  type VariableDeclaration,
  type VariableDeclarator,
  Visitor,
} from "oxc-parser";

import {
  type BuildType,
  ConfigBuilder,
  type ImportInfo,
  initBuildAdapters,
  type ProviderConfig,
  renderImportStatements,
  type UpdateStrategy,
} from "./ConfigBuilder";
import { p } from "./prompts";

export type ManagedHelperStrategy =
  | "merge-object"
  | "preserve-existing"
  | "replace";

export type ManagedHelperStatement = {
  name: string;
  code: string;
  strategy: ManagedHelperStrategy;
  replaceIncompatibleProperties?: string[];
};

export type CreateHotUpdaterConfigScaffoldOptions = {
  build: BuildType;
  storage: ProviderConfig;
  database: ProviderConfig;
  plugins: ProviderConfig;
  extraImports?: ImportInfo[];
  helperStatements?: ManagedHelperStatement[];
  /** Overrides the build adapter's default strategy. */
  updateStrategy?: UpdateStrategy;
};

export type CreateHotUpdaterConfigScaffoldFromBuilderOptions = {
  helperStatements?: ManagedHelperStatement[];
  /** Overrides the build adapter's default strategy. */
  updateStrategy?: UpdateStrategy;
};

export type HotUpdaterConfigScaffold = {
  text: string;
  imports: ImportInfo[];
  build: {
    initializer: string;
    callee: string;
  };
  storage: {
    initializer: string;
    callee: string;
    /** Options of the project's call the rewrite drops: `ProviderConfig.removedOptions`. */
    removedOptions?: readonly string[];
  };
  database: {
    initializer: string;
    callee: string;
    /** Options of the project's call the rewrite drops: `ProviderConfig.removedOptions`. */
    removedOptions?: readonly string[];
  };
  /** The server's plugin factory array. */
  plugins: {
    initializer: string;
  };
  helperStatements: ManagedHelperStatement[];
  updateStrategy: string;
};

export type WriteHotUpdaterConfigResult = {
  status: "created" | "merged" | "skipped";
  path: string;
  reason?: string;
};

/**
 * Legacy: build adapters earlier releases' init wrote that no SDK manifest
 * registers any more, by factory, with the init choice that succeeded each.
 * A config still calling one keeps its build when init offers that choice.
 */
const LEGACY_BUILD_FACTORIES: Readonly<Record<string, BuildType | null>> = {
  bare: "bare",
  one: null,
};
/**
 * Legacy: the import specifiers of those factories, and the root of
 * `@hot-updater/nitro-ui`, which exported Nitro UI's early previews' build
 * adapter.
 */
const LEGACY_BUILD_IMPORT_PACKAGES = [
  "@hot-updater/bare",
  "@hot-updater/one",
  "@hot-updater/nitro-ui",
];

const initAdapterEntries = Object.values(initBuildAdapters);
/** Build adapter factories init writes or once wrote. */
const KNOWN_BUILD_CALLEES = new Set<string>([
  ...initAdapterEntries.map(({ factory }) => factory),
  ...Object.keys(LEGACY_BUILD_FACTORIES),
]);
/** Build adapter packages, whose imports a kept build still needs. */
const BUILD_IMPORT_PACKAGES = new Set<string>([
  ...initAdapterEntries.map(({ specifier }) => specifier),
  ...LEGACY_BUILD_IMPORT_PACKAGES,
]);

/** Whether a config's `existingCallee` build stays when init offers `nextCallee`. */
const keepsLegacyBuild = (existingCallee: string, nextCallee: string) => {
  const successor = Object.hasOwn(LEGACY_BUILD_FACTORIES, existingCallee)
    ? LEGACY_BUILD_FACTORIES[existingCallee]
    : null;
  return (
    successor != null && initBuildAdapters[successor].factory === nextCallee
  );
};

const HOT_UPDATER_CONFIG_PATH = "hot-updater.config.ts";
const CONFIG_FILE_NAME = "hot-updater.config.ts";
const MANAGED_IMPORT_PACKAGES = new Set([
  "firebase-admin",
  "firebase-admin/app",
  "hot-updater",
  "hot-updater/plugins",
  "@aws-sdk/credential-provider-sso",
  "@aws-sdk/credential-providers",
  "@hot-updater/aws",
  "@hot-updater/azure",
  "@hot-updater/cloudflare",
  "@hot-updater/firebase",
  "@hot-updater/postgres",
  "@hot-updater/server/plugins",
  "@hot-updater/supabase",
  "@hot-updater/vercel",
  ...BUILD_IMPORT_PACKAGES,
]);
const MANAGED_HELPER_NAMES = new Set([
  "awsOptions",
  "commonOptions",
  "credential",
  // The `secretEnv` helpers of earlier 1.2 configs, which `secret()` replaces.
  "databaseSecrets",
  "deploySecrets",
  "storageSecrets",
]);

type ConfigSource = {
  readonly program: Program;
  readonly text: string;
};

type ImportDeclarationNode = Extract<
  Program["body"][number],
  { type: "ImportDeclaration" }
>;

const importDeclarationsOf = (source: ConfigSource) =>
  source.program.body.filter(
    (statement): statement is ImportDeclarationNode =>
      statement.type === "ImportDeclaration",
  );

type TopLevelStatement = Program["body"][number];

type ConfigObject = {
  readonly exportDeclaration: ExportDefaultDeclaration;
  readonly objectExpression: ObjectExpression;
};

type ParsedVariableStatement = {
  readonly source: ConfigSource;
  readonly statement: VariableDeclaration;
  readonly declaration: VariableDeclarator;
};

type CallSource = {
  readonly callExpression: CallExpression;
  readonly source: ConfigSource;
};

type ObjectSource = {
  readonly objectExpression: ObjectExpression;
  readonly source: ConfigSource;
};

type ManagedConfigObject = {
  readonly objectExpression: ObjectExpression;
  readonly source: ConfigSource;
};

type TextEdit = {
  readonly start: number;
  readonly end: number;
  readonly text: string;
};

type ConfigTextMergeResult =
  | { readonly text: string }
  | { readonly reason: string };

const parseConfigSource = (text: string): ConfigSource | null => {
  const result = parseSync(CONFIG_FILE_NAME, text, {
    astType: "ts",
    lang: "ts",
    preserveParens: false,
    sourceType: "module",
    showSemanticErrors: false,
  });

  if (result.errors.length > 0) {
    return null;
  }

  return {
    program: result.program,
    text,
  };
};

const getNodeText = (source: ConfigSource, node: Span) =>
  source.text.slice(node.start, node.end);

const getTopLevelFullStart = (
  source: ConfigSource,
  statement: TopLevelStatement,
) => {
  const statementIndex = source.program.body.findIndex(
    (candidate) => candidate === statement,
  );
  if (statementIndex <= 0) {
    return statementIndex === 0 ? 0 : statement.start;
  }

  return source.program.body[statementIndex - 1]?.end ?? statement.start;
};

const getStatementText = (source: ConfigSource, statement: TopLevelStatement) =>
  source.text
    .slice(getTopLevelFullStart(source, statement), statement.end)
    .trim();

const parseVariableStatement = (
  text: string,
): ParsedVariableStatement | null => {
  const source = parseConfigSource(text);
  if (!source) {
    return null;
  }

  const statement = source.program.body.find(
    (candidate) => candidate.type === "VariableDeclaration",
  );
  if (statement?.type !== "VariableDeclaration") {
    return null;
  }

  const declaration = statement.declarations[0];
  if (declaration?.id.type !== "Identifier" || !declaration.init) {
    return null;
  }

  return {
    source,
    statement,
    declaration,
  };
};

const getConfigObjectExpression = (
  argument: CallExpression["arguments"][number] | undefined,
) => {
  const expression =
    argument?.type === "TSSatisfiesExpression" ? argument.expression : argument;
  return expression?.type === "ObjectExpression" ? expression : null;
};

const findDefineConfigObject = (source: ConfigSource): ConfigObject | null => {
  const exportDeclaration = source.program.body.find((statement) => {
    if (statement.type !== "ExportDefaultDeclaration") {
      return false;
    }

    const declaration = statement.declaration;
    if (
      declaration.type !== "CallExpression" ||
      declaration.callee.type !== "Identifier"
    ) {
      return false;
    }

    return (
      declaration.callee.name === "defineConfig" &&
      getConfigObjectExpression(declaration.arguments[0]) !== null
    );
  });

  if (exportDeclaration?.type !== "ExportDefaultDeclaration") {
    return null;
  }

  const declaration = exportDeclaration.declaration;
  if (declaration.type !== "CallExpression") {
    return null;
  }

  const objectExpression = getConfigObjectExpression(declaration.arguments[0]);
  if (!objectExpression) {
    return null;
  }

  return {
    exportDeclaration,
    objectExpression,
  };
};

const getObjectPropertyName = (property: ObjectPropertyKind): string | null => {
  if (property.type === "SpreadElement" || property.computed) {
    return null;
  }

  const { key } = property;
  if (key.type === "Identifier") {
    return key.name;
  }

  if (
    key.type === "Literal" &&
    (typeof key.value === "string" || typeof key.value === "number")
  ) {
    return String(key.value);
  }

  return null;
};

const isDataProperty = (
  property: ObjectPropertyKind,
): property is ObjectProperty =>
  property.type === "Property" &&
  property.kind === "init" &&
  !property.method &&
  !property.shorthand;

/** `process.env.HOT_UPDATER_*`, with or without `!`. */
const isHotUpdaterEnvRead = (expression: Expression): boolean => {
  const read =
    expression.type === "TSNonNullExpression"
      ? expression.expression
      : expression;
  return (
    read.type === "MemberExpression" &&
    !read.computed &&
    read.property.type === "Identifier" &&
    read.property.name.startsWith("HOT_UPDATER_") &&
    read.object.type === "MemberExpression" &&
    !read.object.computed &&
    read.object.object.type === "Identifier" &&
    read.object.object.name === "process" &&
    read.object.property.type === "Identifier" &&
    read.object.property.name === "env"
  );
};

/** `secret("<name>")`, the credential init writes. */
const isSecretCall = (expression: Expression): boolean =>
  expression.type === "CallExpression" &&
  expression.callee.type === "Identifier" &&
  expression.callee.name === "secret" &&
  expression.arguments.length === 1 &&
  expression.arguments[0]?.type === "Literal" &&
  typeof expression.arguments[0].value === "string";

/**
 * A value init writes into a managed adapter's options: a string, a
 * `process.env.HOT_UPDATER_*` read, as configs of 1.1 read every value, a
 * `secret("<name>")`, or an object of only those, such as `credentials`.
 * Init replaces it with what its run resolves; any other value is the
 * project's own and kept.
 */
const isInitWrittenValue = (expression: Expression): boolean =>
  (expression.type === "Literal" && typeof expression.value === "string") ||
  isHotUpdaterEnvRead(expression) ||
  isSecretCall(expression) ||
  (expression.type === "ObjectExpression" &&
    expression.properties.length > 0 &&
    expression.properties.every(
      (property) =>
        isDataProperty(property) && isInitWrittenValue(property.value),
    ));

const dedentBlock = (text: string) => {
  const lines = text.replace(/\s+$/, "").split("\n");
  const indents = lines
    .filter((line) => line.trim() !== "")
    .map((line) => line.match(/^\s*/)?.[0].length ?? 0);
  const minIndent = indents.length > 0 ? Math.min(...indents) : 0;

  return lines.map((line) => line.slice(minIndent)).join("\n");
};

const indentBlock = (text: string, indent: string) =>
  dedentBlock(text)
    .split("\n")
    .map((line) => `${indent}${line}`)
    .join("\n");

const lineStartOf = (text: string, position: number) =>
  text.lastIndexOf("\n", position - 1) + 1;

/** The indentation of the line `position` is on. */
const lineIndentAt = (text: string, position: number) =>
  /^[ \t]*/.exec(text.slice(lineStartOf(text, position)))?.[0] ?? "";

/** Whether `node` is the first thing on its line. */
const startsLine = (text: string, node: Span) =>
  /^[ \t]*$/.test(text.slice(lineStartOf(text, node.start), node.start));

/**
 * A property's text with the indentation of its line, so that a property
 * spanning lines dedents and indents as one block.
 */
const getPropertyBlockText = (source: ConfigSource, property: Span) =>
  source.text.slice(
    startsLine(source.text, property)
      ? lineStartOf(source.text, property.start)
      : property.start,
    property.end,
  );

/**
 * The edits, relative to `object`'s start, that add `propertyTexts` after its
 * last property: each on a line of its own, after that property's comma and
 * whatever comment shares its line, or after it on the line of a one-line
 * object.
 */
const appendPropertiesEdits = (
  source: ConfigSource,
  object: ObjectExpression,
  propertyTexts: readonly string[],
): TextEdit[] => {
  if (propertyTexts.length === 0) {
    return [];
  }

  const { text } = source;
  const closeBrace = object.end - 1;
  const relative = (position: number) => position - object.start;
  const closingIndent = lineIndentAt(text, closeBrace);
  const last = object.properties.at(-1);
  if (!last) {
    const childIndent = `${closingIndent}  `;
    return [
      {
        start: relative(object.start + 1),
        end: relative(closeBrace),
        text: `\n${propertyTexts
          .map((propertyText) => indentBlock(propertyText, childIndent))
          .join(",\n")},\n${closingIndent}`,
      },
    ];
  }

  const comma = /^\s*,/.exec(text.slice(last.end, closeBrace));
  const afterLast = last.end + (comma?.[0].length ?? 0);
  const lineEnd = text.indexOf("\n", afterLast);
  if (!startsLine(text, last) || lineEnd === -1 || lineEnd > closeBrace) {
    return [
      {
        start: relative(afterLast),
        end: relative(afterLast),
        text: `${comma ? " " : ", "}${propertyTexts
          .map((propertyText) => dedentBlock(propertyText))
          .join(", ")}`,
      },
    ];
  }

  const childIndent = lineIndentAt(text, last.start);
  return [
    ...(comma
      ? []
      : [{ start: relative(last.end), end: relative(last.end), text: "," }]),
    {
      start: relative(lineEnd),
      end: relative(lineEnd),
      text: `\n${propertyTexts
        .map((propertyText) => indentBlock(propertyText, childIndent))
        .join(",\n")},`,
    },
  ];
};

const mergeObjectLiteralText = (
  existingObject: ObjectSource,
  newObject: ObjectSource,
  replaceIncompatibleProperties: readonly string[] = [],
): string | null => {
  const existingText = getNodeText(
    existingObject.source,
    existingObject.objectExpression,
  );
  const existingPropertyNames = new Set<string>();
  const existingSpreadTexts = new Set<string>();
  const edits: TextEdit[] = [];

  for (const property of existingObject.objectExpression.properties) {
    if (property.type === "SpreadElement") {
      existingSpreadTexts.add(
        getNodeText(existingObject.source, property.argument).trim(),
      );
      continue;
    }

    const propertyName = getObjectPropertyName(property);
    if (!propertyName) {
      continue;
    }

    existingPropertyNames.add(propertyName);
    const nextProperty = newObject.objectExpression.properties.find(
      (candidate) => getObjectPropertyName(candidate) === propertyName,
    );
    if (
      !nextProperty ||
      !isDataProperty(property) ||
      !isDataProperty(nextProperty)
    ) {
      continue;
    }

    // A value init wrote, which init's run now resolves again.
    if (isInitWrittenValue(property.value)) {
      edits.push({
        start: property.value.start - existingObject.objectExpression.start,
        end: property.value.end - existingObject.objectExpression.start,
        text: getNodeText(newObject.source, nextProperty.value),
      });
      continue;
    }

    const existingCallee = getCallCallee(property.value);
    const nextCallee = getCallCallee(nextProperty.value);
    const hasIncompatibleValue =
      (existingCallee !== null &&
        nextCallee !== null &&
        existingCallee !== nextCallee) ||
      property.value.type !== nextProperty.value.type;
    if (
      replaceIncompatibleProperties.includes(propertyName) &&
      hasIncompatibleValue
    ) {
      edits.push({
        start: property.value.start - existingObject.objectExpression.start,
        end: property.value.end - existingObject.objectExpression.start,
        text: getNodeText(newObject.source, nextProperty.value),
      });
      continue;
    }

    if (
      property.value.type === "ObjectExpression" &&
      nextProperty.value.type === "ObjectExpression"
    ) {
      const mergedValue = mergeObjectLiteralText(
        {
          objectExpression: property.value,
          source: existingObject.source,
        },
        {
          objectExpression: nextProperty.value,
          source: newObject.source,
        },
        replaceIncompatibleProperties,
      );
      if (!mergedValue) {
        return null;
      }

      edits.push({
        start: property.value.start - existingObject.objectExpression.start,
        end: property.value.end - existingObject.objectExpression.start,
        text: mergedValue,
      });
    }
  }

  const missingPropertyTexts = newObject.objectExpression.properties
    .filter((property) => {
      if (property.type === "SpreadElement") {
        return !existingSpreadTexts.has(
          getNodeText(newObject.source, property.argument).trim(),
        );
      }

      const propertyName = getObjectPropertyName(property);
      return propertyName ? !existingPropertyNames.has(propertyName) : false;
    })
    .map((property) => getPropertyBlockText(newObject.source, property));

  return applyTextEdits(existingText, [
    ...edits,
    ...appendPropertiesEdits(
      existingObject.source,
      existingObject.objectExpression,
      missingPropertyTexts,
    ),
  ]);
};

/**
 * The edit that deletes `property` from its object: with its comma, and with
 * the rest of its line when the property starts one.
 */
const removePropertyEdit = (text: string, property: Span): TextEdit => {
  const comma = /^[ \t]*,/.exec(text.slice(property.end));
  const end = property.end + (comma?.[0].length ?? 0);
  if (startsLine(text, property)) {
    const rest = /^[ \t]*(?:\/\/[^\n]*)?\n/.exec(text.slice(end));
    return {
      start: lineStartOf(text, property.start),
      end: end + (rest?.[0].length ?? 0),
      text: "",
    };
  }
  const space = /^[ \t]*/.exec(text.slice(end));
  return {
    start: property.start,
    end: end + (space?.[0].length ?? 0),
    text: "",
  };
};

const parseCall = (text: string): CallSource | null => {
  const source = parseConfigSource(`(${text});`);
  const statement = source?.program.body[0];
  return source &&
    statement?.type === "ExpressionStatement" &&
    statement.expression.type === "CallExpression"
    ? { callExpression: statement.expression, source }
    : null;
};

/**
 * The project's call without its spreads of the managed helpers the rebuilt
 * config no longer declares, and without the options the adapter no longer
 * takes (`removedOptions`).
 */
const withoutDroppedHelpers = (
  call: CallSource,
  droppedHelpers: ReadonlySet<string>,
  removedOptions: readonly string[] = [],
): CallSource | null => {
  const [argument] = call.callExpression.arguments;
  if (
    call.callExpression.arguments.length !== 1 ||
    argument?.type !== "ObjectExpression"
  ) {
    return call;
  }

  const callStart = call.callExpression.start;
  const edits = argument.properties
    .filter((property) =>
      property.type === "SpreadElement"
        ? property.argument.type === "Identifier" &&
          droppedHelpers.has(property.argument.name)
        : removedOptions.includes(getObjectPropertyName(property) ?? ""),
    )
    .map((property) => {
      const edit = removePropertyEdit(call.source.text, property);
      return {
        ...edit,
        start: edit.start - callStart,
        end: edit.end - callStart,
      };
    });
  if (edits.length === 0) {
    return call;
  }

  return parseCall(
    applyTextEdits(getNodeText(call.source, call.callExpression), edits),
  );
};

/** Whether `text` uses one of `names`; text that doesn't parse counts as a use. */
const usesAny = (text: string, names: ReadonlySet<string>) => {
  if (names.size === 0) {
    return false;
  }
  const used = usedIdentifiers(`(${text});`);
  return used === null || [...names].some((name) => used.has(name));
};

const buildMergedCallInitializer = (
  existing: CallSource,
  next: CallSource,
  droppedHelpers: ReadonlySet<string>,
  removedOptions: readonly string[],
) => {
  const project = withoutDroppedHelpers(
    existing,
    droppedHelpers,
    removedOptions,
  );
  if (!project) {
    return null;
  }

  const [existingArgument] = project.callExpression.arguments;
  const [nextArgument] = next.callExpression.arguments;

  if (
    project.callExpression.arguments.length === 1 &&
    next.callExpression.arguments.length === 1 &&
    existingArgument?.type === "ObjectExpression" &&
    nextArgument?.type === "ObjectExpression"
  ) {
    const mergedObjectLiteral = mergeObjectLiteralText(
      {
        objectExpression: existingArgument,
        source: project.source,
      },
      {
        objectExpression: nextArgument,
        source: next.source,
      },
    );
    if (!mergedObjectLiteral) {
      return null;
    }

    return `${getNodeText(
      project.source,
      project.callExpression.callee,
    )}(${mergedObjectLiteral})`;
  }

  return getNodeText(project.source, project.callExpression);
};

const findManagedProperty = (
  objectExpression: ObjectExpression,
  propertyName: string,
): ObjectProperty | null => {
  const property = objectExpression.properties.find(
    (candidate) =>
      candidate.type === "Property" &&
      candidate.kind === "init" &&
      !candidate.method &&
      !candidate.shorthand &&
      getObjectPropertyName(candidate) === propertyName,
  );

  return property?.type === "Property" ? property : null;
};

/** The `name` property, written either way: `name: value` or `name`. */
const findAnyProperty = (
  objectExpression: ObjectExpression,
  name: string,
): ObjectProperty | null => {
  const property = objectExpression.properties.find(
    (candidate) =>
      candidate.type === "Property" &&
      candidate.kind === "init" &&
      !candidate.method &&
      getObjectPropertyName(candidate) === name,
  );

  return property?.type === "Property" ? property : null;
};

/** The `plugins` property, written either way: `plugins: [...]` or `plugins`. */
const findPluginsProperty = (
  objectExpression: ObjectExpression,
): ObjectProperty | null => findAnyProperty(objectExpression, "plugins");

const getCallCallee = (expression: Expression) => {
  if (
    expression.type !== "CallExpression" ||
    expression.callee.type !== "Identifier"
  ) {
    return null;
  }

  return expression.callee.name;
};

const mergeHelperStatement = (
  existingStatementText: string,
  helper: ManagedHelperStatement,
) => {
  if (helper.strategy === "preserve-existing") {
    return existingStatementText;
  }

  if (helper.strategy === "replace") {
    return helper.code.trim();
  }

  const existingStatement = parseVariableStatement(existingStatementText);
  const nextStatement = parseVariableStatement(helper.code);
  if (!existingStatement || !nextStatement) {
    return null;
  }

  const existingInitializer = existingStatement.declaration.init;
  const nextInitializer = nextStatement.declaration.init;
  if (
    existingInitializer?.type !== "ObjectExpression" ||
    nextInitializer?.type !== "ObjectExpression"
  ) {
    return null;
  }

  const mergedInitializer = mergeObjectLiteralText(
    {
      objectExpression: existingInitializer,
      source: existingStatement.source,
    },
    {
      objectExpression: nextInitializer,
      source: nextStatement.source,
    },
    helper.replaceIncompatibleProperties,
  );
  if (!mergedInitializer) {
    return null;
  }

  const declarationKind =
    existingStatement.statement.kind === "let" ||
    existingStatement.statement.kind === "var"
      ? existingStatement.statement.kind
      : "const";

  return `${declarationKind} ${helper.name} = ${mergedInitializer};`;
};

/**
 * The config object with the scaffold's `build`, `storage`, `database`, and
 * `plugins`: a call to the same adapter keeps the project's arguments and
 * gains the scaffold's missing ones, and `plugins` is the scaffold's. A build
 * that is not a plain build adapter, such as `withSentry(bare())`, stays the
 * project's (`keptBuild`). The merged call loses its spreads of the managed
 * helpers the rebuilt config no longer declares (`droppedHelpers`), and a
 * call that still uses one takes the scaffold's. Null when `build`,
 * `storage`, or `database` is no call.
 */
const updateManagedObject = (
  existing: ManagedConfigObject,
  next: ManagedConfigObject,
  droppedHelpers: ReadonlySet<string>,
  removedOptions: Readonly<
    Record<"storage" | "database", readonly string[] | undefined>
  >,
): { readonly text: string; readonly keptBuild: boolean } | null => {
  const objectStart = existing.objectExpression.start;
  const objectText = getNodeText(existing.source, existing.objectExpression);
  const propertyEdits: TextEdit[] = [];
  const missingPropertyTexts: string[] = [];
  let keptBuild = false;

  for (const propertyName of ["build", "storage", "database"] as const) {
    const existingProperty = findManagedProperty(
      existing.objectExpression,
      propertyName,
    );
    const nextProperty = findManagedProperty(
      next.objectExpression,
      propertyName,
    );
    if (!nextProperty) {
      continue;
    }

    if (!existingProperty) {
      missingPropertyTexts.push(
        getPropertyBlockText(next.source, nextProperty),
      );
      continue;
    }

    const existingCallee = getCallCallee(existingProperty.value);
    const nextCallee = getCallCallee(nextProperty.value);
    if (!existingCallee || !nextCallee) {
      return null;
    }

    let nextInitializerText = getNodeText(next.source, nextProperty.value);
    if (propertyName === "build") {
      if (
        !KNOWN_BUILD_CALLEES.has(existingCallee) ||
        keepsLegacyBuild(existingCallee, nextCallee)
      ) {
        keptBuild = true;
        continue;
      }

      if (existingCallee === nextCallee) {
        continue;
      }
    } else if (existingCallee === nextCallee) {
      if (
        existingProperty.value.type !== "CallExpression" ||
        nextProperty.value.type !== "CallExpression"
      ) {
        return null;
      }

      const mergedInitializer = buildMergedCallInitializer(
        {
          callExpression: existingProperty.value,
          source: existing.source,
        },
        {
          callExpression: nextProperty.value,
          source: next.source,
        },
        droppedHelpers,
        removedOptions[propertyName] ?? [],
      );
      if (!mergedInitializer) {
        return null;
      }

      if (!usesAny(mergedInitializer, droppedHelpers)) {
        nextInitializerText = mergedInitializer;
      }
    }

    propertyEdits.push({
      start: existingProperty.value.start - objectStart,
      end: existingProperty.value.end - objectStart,
      text: nextInitializerText,
    });
  }

  // The config lists the plugins the server runs, which the scaffold names.
  const existingPlugins = findPluginsProperty(existing.objectExpression);
  const nextPlugins = findPluginsProperty(next.objectExpression);
  if (nextPlugins) {
    const nextPluginsText = getNodeText(next.source, nextPlugins);
    if (!existingPlugins) {
      missingPropertyTexts.push(getPropertyBlockText(next.source, nextPlugins));
    } else if (
      getNodeText(existing.source, existingPlugins).replace(/\s+/gu, "") !==
      nextPluginsText.replace(/\s+/gu, "")
    ) {
      propertyEdits.push({
        start: existingPlugins.start - objectStart,
        end: existingPlugins.end - objectStart,
        text: nextPluginsText,
      });
    }
  }

  // The secrets adapter is the project's: init adds localSecrets() only to a
  // config that sets none.
  const nextSecrets = findAnyProperty(next.objectExpression, "secrets");
  if (nextSecrets && !findAnyProperty(existing.objectExpression, "secrets")) {
    missingPropertyTexts.push(getPropertyBlockText(next.source, nextSecrets));
  }

  return {
    text: applyTextEdits(objectText, [
      ...propertyEdits,
      ...appendPropertiesEdits(
        existing.source,
        existing.objectExpression,
        missingPropertyTexts,
      ),
    ]),
    keptBuild,
  };
};

const getManagedHelperName = (statement: TopLevelStatement) => {
  if (statement.type !== "VariableDeclaration") {
    return null;
  }

  const declaration = statement.declarations[0];
  if (declaration?.id.type !== "Identifier") {
    return null;
  }

  return declaration.id.name;
};

/** Identifier uses, excluding static property names, strings, and comments. */
const usedIdentifiers = (text: string) => {
  const source = parseConfigSource(text);
  if (!source) return null;

  const names = new Set<string>();
  const propertyNames = new Set<number>();
  new Visitor({
    Property(property) {
      if (!property.computed && !property.shorthand) {
        propertyNames.add(property.key.start);
      }
    },
    MemberExpression(member) {
      if (!member.computed) propertyNames.add(member.property.start);
    },
    Identifier(identifier) {
      if (!propertyNames.has(identifier.start)) names.add(identifier.name);
    },
  }).visit(source.program);
  return names;
};

/**
 * What a managed package's existing imports bring that the rebuilt config
 * still uses and the scaffold doesn't import, such as a project's own `cert`
 * from firebase-admin/app beside the `credential` helper init keeps. Named
 * value imports join the scaffold's import of that package; default,
 * namespace, and type imports keep a declaration of their own.
 */
const keptManagedImports = (
  declarations: readonly ImportDeclarationNode[],
  scaffoldImports: readonly ImportInfo[],
  usedText: string,
): { readonly imports: ImportInfo[]; readonly texts: string[] } => {
  const bound = new Set(
    scaffoldImports.flatMap((info) => [
      ...(info.named ?? []).map((name) => name.split(/\s+as\s+/).at(-1)!),
      ...(info.defaultOrNamespace === undefined
        ? []
        : [info.defaultOrNamespace.replace(/^\*\s+as\s+/, "")]),
    ]),
  );
  const imports: ImportInfo[] = [];
  const texts: string[] = [];
  const references = usedIdentifiers(usedText);
  for (const declaration of declarations) {
    const pkg = declaration.source.value;
    const named: string[] = [];
    let defaultName: string | undefined;
    let namespaceName: string | undefined;
    for (const specifier of declaration.specifiers) {
      const local = specifier.local.name;
      if (bound.has(local) || (references && !references.has(local))) continue;
      if (specifier.type === "ImportDefaultSpecifier") {
        defaultName = local;
      } else if (specifier.type === "ImportNamespaceSpecifier") {
        namespaceName = local;
      } else {
        const imported =
          specifier.imported.type === "Identifier"
            ? specifier.imported.name
            : JSON.stringify(specifier.imported.value);
        const name = imported === local ? local : `${imported} as ${local}`;
        named.push(specifier.importKind === "type" ? `type ${name}` : name);
      }
    }
    if (named.length === 0 && !defaultName && !namespaceName) continue;
    if (declaration.importKind === "type") {
      if (named.length > 0)
        texts.push(`import type { ${named.join(", ")} } from "${pkg}";`);
      if (namespaceName)
        texts.push(`import type * as ${namespaceName} from "${pkg}";`);
      if (defaultName) texts.push(`import type ${defaultName} from "${pkg}";`);
      continue;
    }
    if (named.length > 0) imports.push({ pkg, named });
    if (namespaceName)
      texts.push(`import * as ${namespaceName} from "${pkg}";`);
    if (defaultName) texts.push(`import ${defaultName} from "${pkg}";`);
  }
  return { imports, texts };
};

const rebuildImportBlock = (
  source: ConfigSource,
  scaffold: HotUpdaterConfigScaffold,
  {
    keptBuild,
    usedText,
  }: {
    readonly keptBuild: boolean;
    /** The rebuilt config without its imports: what decides which imports stay. */
    readonly usedText: string;
  },
): TextEdit => {
  // Keep environment-loading imports under the existing config's control,
  // and a kept build's adapter import with it. localSecrets() is imported only
  // where the config uses it: a project's own secrets adapter stays.
  const references = usedIdentifiers(usedText);
  const imports = scaffold.imports
    .filter((info) => !(keptBuild && BUILD_IMPORT_PACKAGES.has(info.pkg)))
    .map((info) =>
      info.pkg === "node:fs"
        ? {
            ...info,
            named: info.named?.filter((name) => name !== "existsSync"),
          }
        : info.pkg === "hot-updater" &&
            references &&
            !references.has("localSecrets")
          ? {
              ...info,
              named: info.named?.filter((name) => name !== "localSecrets"),
            }
          : info,
    );
  const importDeclarations = importDeclarationsOf(source);
  const firstImport = importDeclarations[0];
  const lastImport = importDeclarations.at(-1);
  if (!firstImport || !lastImport) {
    return {
      start: 0,
      end: 0,
      text: `${renderImportStatements(imports)}\n\n`,
    };
  }

  const isPreserved = (declaration: ImportDeclarationNode) =>
    !MANAGED_IMPORT_PACKAGES.has(declaration.source.value) ||
    (keptBuild && BUILD_IMPORT_PACKAGES.has(declaration.source.value));
  const preservedImportTexts = importDeclarations
    .filter(isPreserved)
    .map((declaration) =>
      source.text
        .slice(getTopLevelFullStart(source, declaration), declaration.end)
        .trim(),
    );
  const kept = keptManagedImports(
    importDeclarations.filter((declaration) => !isPreserved(declaration)),
    imports,
    usedText,
  );
  const managedImportText = renderImportStatements([
    ...imports,
    ...kept.imports,
  ]);
  const nextImportBlock = [
    ...preservedImportTexts,
    ...kept.texts,
    managedImportText,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    start: getTopLevelFullStart(source, firstImport),
    end: lastImport.end,
    text: nextImportBlock,
  };
};

const rebuildManagedBody = (
  source: ConfigSource,
  exportStart: number,
  scaffold: HotUpdaterConfigScaffold,
): TextEdit | null => {
  const statementsBeforeExport = source.program.body.filter(
    (statement) =>
      statement.type !== "ImportDeclaration" && statement.start < exportStart,
  );
  const managedHelpers = new Map(
    scaffold.helperStatements.map((statement) => [statement.name, statement]),
  );
  const emittedHelpers = new Set<string>();
  const bodyStatements: string[] = [];

  for (const statement of statementsBeforeExport) {
    const helperName = getManagedHelperName(statement);
    if (!helperName || !MANAGED_HELPER_NAMES.has(helperName)) {
      bodyStatements.push(getStatementText(source, statement));
      continue;
    }

    const helper = managedHelpers.get(helperName);
    if (!helper) {
      // Remove helper declarations managed by the previous provider.
      continue;
    }

    const mergedHelper = mergeHelperStatement(
      getStatementText(source, statement),
      helper,
    );
    if (!mergedHelper) {
      return null;
    }

    emittedHelpers.add(helperName);
    bodyStatements.push(mergedHelper);
  }

  for (const helper of scaffold.helperStatements) {
    if (!emittedHelpers.has(helper.name)) {
      bodyStatements.push(helper.code.trim());
    }
  }

  const bodyText = bodyStatements.filter(Boolean).join("\n\n");
  const managedBody = bodyText ? `\n\n${bodyText}\n\n` : "\n\n";
  const lastImport = source.program.body
    .filter((statement) => statement.type === "ImportDeclaration")
    .at(-1);

  return {
    start: lastImport?.end ?? 0,
    end: exportStart,
    text: managedBody,
  };
};

const applyTextEdits = (sourceText: string, edits: readonly TextEdit[]) => {
  let mergedText = sourceText;
  for (const edit of [...edits].sort(
    (left, right) => right.start - left.start,
  )) {
    mergedText =
      mergedText.slice(0, edit.start) + edit.text + mergedText.slice(edit.end);
  }
  return mergedText;
};

const mergeHotUpdaterConfigText = (
  existingText: string,
  scaffold: HotUpdaterConfigScaffold,
): ConfigTextMergeResult => {
  const existingSource = parseConfigSource(existingText);
  const nextSource = parseConfigSource(scaffold.text);
  if (!existingSource || !nextSource) {
    return {
      reason:
        "Existing config is not a supported `export default defineConfig({ ... })` shape.",
    };
  }

  const existingConfig = findDefineConfigObject(existingSource);
  const nextConfig = findDefineConfigObject(nextSource);
  if (!existingConfig || !nextConfig) {
    return {
      reason:
        "Existing config is not a supported `export default defineConfig({ ... })` shape.",
    };
  }

  const existingPlugins = findPluginsProperty(existingConfig.objectExpression);
  if (
    existingPlugins &&
    existingConfig.objectExpression.properties.some(
      (property) =>
        property.start > existingPlugins.start &&
        (property.type === "SpreadElement" ||
          property.computed ||
          getObjectPropertyName(property) === "plugins"),
    )
  ) {
    return {
      reason:
        "A later spread or property can overwrite plugins. Move plugins after it before running init again.",
    };
  }

  // The managed helpers the rebuilt body drops, such as v0's `commonOptions`.
  const scaffoldHelpers = new Set(
    scaffold.helperStatements.map((helper) => helper.name),
  );
  const droppedHelpers = new Set(
    existingSource.program.body.flatMap((statement) => {
      const name =
        statement.start < existingConfig.exportDeclaration.start
          ? getManagedHelperName(statement)
          : null;
      return name !== null &&
        MANAGED_HELPER_NAMES.has(name) &&
        !scaffoldHelpers.has(name)
        ? [name]
        : [];
    }),
  );
  const nextObject = updateManagedObject(
    {
      objectExpression: existingConfig.objectExpression,
      source: existingSource,
    },
    {
      objectExpression: nextConfig.objectExpression,
      source: nextSource,
    },
    droppedHelpers,
    {
      storage: scaffold.storage.removedOptions,
      database: scaffold.database.removedOptions,
    },
  );
  if (!nextObject) {
    return {
      reason:
        "Existing config uses dynamic build/storage/database expressions that cannot be merged safely.",
    };
  }

  const exportFullStart = getTopLevelFullStart(
    existingSource,
    existingConfig.exportDeclaration,
  );
  const exportLeadingTrivia = existingText.slice(
    exportFullStart,
    existingConfig.exportDeclaration.start,
  );
  const firstTriviaContent = exportLeadingTrivia.search(/\S/);
  const managedBodyEnd =
    firstTriviaContent === -1
      ? existingConfig.exportDeclaration.start
      : exportFullStart + firstTriviaContent;
  const bodyEdit = rebuildManagedBody(existingSource, managedBodyEnd, scaffold);
  if (!bodyEdit) {
    return {
      reason: "Existing helper declarations could not be merged safely.",
    };
  }

  const objectEdit: TextEdit = {
    start: existingConfig.objectExpression.start,
    end: existingConfig.objectExpression.end,
    text: nextObject.text,
  };
  // The rebuilt config with its imports blanked out, which decides the
  // imports a managed package keeps beyond the scaffold's.
  const usedText = applyTextEdits(existingText, [
    objectEdit,
    bodyEdit,
    ...importDeclarationsOf(existingSource).map((declaration) => ({
      start: declaration.start,
      end: declaration.end,
      text: "",
    })),
  ]);
  const usedSource = parseConfigSource(usedText);
  const usedConfig = usedSource && findDefineConfigObject(usedSource);
  const plugins =
    usedConfig && findPluginsProperty(usedConfig.objectExpression);
  // New factory calls do not count as uses of the project's old imports.
  const keptReferences = usedIdentifiers(
    plugins
      ? applyTextEdits(usedText, [
          { start: plugins.start, end: plugins.end, text: "plugins: []" },
        ])
      : usedText,
  );

  // A name the project imports from elsewhere, such as its own `insights`
  // factory, can't also take the scaffold's import of that name.
  const scaffoldNames = new Map(
    scaffold.imports.flatMap((info) =>
      (info.named ?? []).map((name) => {
        const parts = name.split(/\s+as\s+/);
        return [parts.at(-1)!, { pkg: info.pkg, imported: parts[0] }] as const;
      }),
    ),
  );
  const bindings: (BindingPattern | BindingRestElement)[] = [];
  for (const statement of usedSource?.program.body ?? []) {
    const declaration =
      statement.type === "ExportNamedDeclaration"
        ? statement.declaration
        : statement;
    if (declaration?.type === "VariableDeclaration") {
      bindings.push(...declaration.declarations.map(({ id }) => id));
    } else if (
      (declaration?.type === "FunctionDeclaration" ||
        declaration?.type === "ClassDeclaration") &&
      declaration.id
    ) {
      bindings.push(declaration.id);
    }
  }
  for (const binding of bindings) {
    if (binding.type === "Identifier" && scaffoldNames.has(binding.name)) {
      return {
        reason: `The declaration of ${binding.name} conflicts with an import init needs.`,
      };
    }
    if (binding.type === "ObjectPattern") {
      bindings.push(
        ...binding.properties.map((property) =>
          property.type === "RestElement" ? property.argument : property.value,
        ),
      );
    } else if (binding.type === "ArrayPattern") {
      bindings.push(...binding.elements.filter((element) => element !== null));
    } else if (binding.type === "AssignmentPattern") {
      bindings.push(binding.left);
    } else if (binding.type === "RestElement") {
      bindings.push(binding.argument);
    }
  }
  for (const declaration of importDeclarationsOf(existingSource)) {
    const pkg = declaration.source.value;
    for (const specifier of declaration.specifiers) {
      if (
        MANAGED_IMPORT_PACKAGES.has(pkg) &&
        !(nextObject.keptBuild && BUILD_IMPORT_PACKAGES.has(pkg)) &&
        keptReferences &&
        !keptReferences.has(specifier.local.name)
      ) {
        continue;
      }
      const scaffoldImport = scaffoldNames.get(specifier.local.name);
      const imported =
        specifier.type === "ImportSpecifier" &&
        specifier.imported.type === "Identifier"
          ? specifier.imported.name
          : null;
      // The same export from another managed package, such as `postgres`
      // now that @hot-updater/vercel re-exports it, moves to the scaffold's.
      if (
        scaffoldImport !== undefined &&
        (scaffoldImport.imported !== imported ||
          (scaffoldImport.pkg !== pkg && !MANAGED_IMPORT_PACKAGES.has(pkg)))
      ) {
        return {
          reason: `The import of ${specifier.local.name} from "${pkg}" takes the name init imports from "${scaffoldImport.pkg}".`,
        };
      }
    }
  }

  const mergedText = applyTextEdits(existingText, [
    objectEdit,
    bodyEdit,
    rebuildImportBlock(existingSource, scaffold, {
      keptBuild: nextObject.keptBuild,
      usedText,
    }),
  ]);
  return { text: mergedText };
};

const extractCallIdentifier = (initializer: string) => {
  const match = /^\s*([A-Za-z_$][\w$]*)\s*\(/.exec(initializer);
  if (!match) {
    throw new Error(`Failed to extract call identifier from "${initializer}"`);
  }

  return match[1];
};

export const createHotUpdaterConfigScaffold = ({
  build,
  storage,
  database,
  plugins,
  extraImports = [],
  helperStatements = [],
  updateStrategy,
}: CreateHotUpdaterConfigScaffoldOptions): HotUpdaterConfigScaffold => {
  const intermediateCode = helperStatements
    .map((statement) => statement.code.trim())
    .filter(Boolean)
    .join("\n\n");

  const builder = new ConfigBuilder()
    .setBuildType(build)
    .setStorage(storage)
    .setDatabase(database)
    .setPlugins(plugins);

  for (const extraImport of extraImports) {
    builder.addImport(extraImport);
  }

  if (intermediateCode) {
    builder.setIntermediateCode(intermediateCode);
  }

  return createHotUpdaterConfigScaffoldFromBuilder(builder, {
    helperStatements,
    updateStrategy,
  });
};

export const createHotUpdaterConfigScaffoldFromBuilder = (
  builder: ConfigBuilder,
  {
    helperStatements = [],
    updateStrategy,
  }: CreateHotUpdaterConfigScaffoldFromBuilderOptions = {},
): HotUpdaterConfigScaffold => {
  if (updateStrategy !== undefined) builder.setUpdateStrategy(updateStrategy);
  const scaffold = builder.getScaffold();
  return {
    text: scaffold.text,
    imports: scaffold.imports,
    build: {
      initializer: scaffold.buildConfigString,
      callee: extractCallIdentifier(scaffold.buildConfigString),
    },
    storage: {
      initializer: scaffold.storageConfigString,
      callee: extractCallIdentifier(scaffold.storageConfigString),
      removedOptions: scaffold.storageRemovedOptions,
    },
    database: {
      initializer: scaffold.databaseConfigString,
      callee: extractCallIdentifier(scaffold.databaseConfigString),
      removedOptions: scaffold.databaseRemovedOptions,
    },
    plugins: {
      initializer: scaffold.pluginsConfigString,
    },
    helperStatements,
    updateStrategy: `"${scaffold.updateStrategy}"`,
  };
};

const readTextFile = (filePath: string) =>
  fs.readFile(filePath, "utf-8").catch((error) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }

    throw error;
  });

/**
 * Writes hot-updater.config.ts: the scaffold's when there is none, or the
 * existing config with the scaffold's build, storage, database, plugins, and
 * helpers merged in, keeping the project's own settings.
 */
/**
 * Whether `hot-updater.config.ts` in `cwd` sets a team `secrets` adapter,
 * read from its text: a `secrets` property other than `localSecrets(...)`,
 * or a config whose shape init can't read. False without the file. Init
 * reads the store through the loaded config, so one that sets a store but
 * doesn't load must be fixed first.
 */
export const configSetsTeamSecrets = async (cwd: string): Promise<boolean> => {
  const text = await readTextFile(path.join(cwd, HOT_UPDATER_CONFIG_PATH));
  if (text === null) return false;
  const source = parseConfigSource(text);
  const config = source && findDefineConfigObject(source);
  if (!config) return true;
  const secrets = findAnyProperty(config.objectExpression, "secrets");
  return secrets !== null && getCallCallee(secrets.value) !== "localSecrets";
};

/**
 * The `updateStrategy` a config's text sets: its string, or `appVersion`,
 * loadConfig's default, when the config sets none. Null when the text
 * doesn't say: a value that isn't a string literal (`as const` and
 * `satisfies` aside), a getter, a key written twice, a spread or computed key
 * after it (or anywhere, without one) that could set it at load, or a config
 * whose shape it can't read.
 */
export const readConfigUpdateStrategy = (
  text: string,
): UpdateStrategy | null => {
  const source = parseConfigSource(text);
  const config = source && findDefineConfigObject(source);
  if (!config) return null;
  const { properties } = config.objectExpression;
  const isDynamic = (property: ObjectPropertyKind) =>
    property.type === "SpreadElement" || property.computed;
  const named = properties.filter(
    (property) => getObjectPropertyName(property) === "updateStrategy",
  );
  const [property] = named;
  if (property === undefined) {
    return properties.some(isDynamic) ? null : "appVersion";
  }
  if (
    named.length > 1 ||
    property.type !== "Property" ||
    property.kind !== "init" ||
    property.method ||
    properties.slice(properties.indexOf(property) + 1).some(isDynamic)
  ) {
    return null;
  }
  let value = property.value;
  while (
    value.type === "TSAsExpression" ||
    value.type === "TSSatisfiesExpression" ||
    value.type === "ParenthesizedExpression"
  ) {
    value = value.expression;
  }
  return value.type === "Literal" &&
    (value.value === "appVersion" || value.value === "fingerprint")
    ? value.value
    : null;
};

export const writeHotUpdaterConfig = async (
  scaffold: HotUpdaterConfigScaffold,
  filePath = HOT_UPDATER_CONFIG_PATH,
): Promise<WriteHotUpdaterConfigResult> => {
  const existingText = await readTextFile(filePath);

  if (existingText === null) {
    await fs.writeFile(filePath, `${scaffold.text}\n`, "utf-8");
    return {
      status: "created",
      path: filePath,
    };
  }

  const mergeResult = mergeHotUpdaterConfigText(existingText, scaffold);
  if ("reason" in mergeResult) {
    return {
      status: "skipped",
      path: filePath,
      reason: mergeResult.reason,
    };
  }

  await fs.writeFile(filePath, mergeResult.text, "utf-8");
  return {
    status: "merged",
    path: filePath,
  };
};

/**
 * What a config needs for the scaffold's storage, database, and plugins:
 * their imports, the helpers they read, and the properties themselves.
 */
const renderServerSettings = (scaffold: HotUpdaterConfigScaffold) => {
  const imports = scaffold.imports.filter(
    ({ pkg }) =>
      pkg !== "hot-updater" &&
      pkg !== "node:fs" &&
      !BUILD_IMPORT_PACKAGES.has(pkg),
  );
  const plugins = scaffold.plugins.initializer;
  return [
    renderImportStatements(imports),
    ...scaffold.helperStatements.map(({ code }) => code.trim()),
    [
      `  storage: ${scaffold.storage.initializer},`,
      `  database: ${scaffold.database.initializer},`,
      `  ${plugins === "plugins" ? "plugins" : `plugins: ${plugins}`},`,
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
};

/**
 * Writes hot-updater.config.ts and says what it did. `settings` names the
 * provider in messages, such as "Supabase". A config it cannot merge is
 * kept, with what to add to it.
 */
export const writeHotUpdaterFiles = async (
  scaffold: HotUpdaterConfigScaffold,
  { cwd = process.cwd(), settings }: { cwd?: string; settings: string },
): Promise<{ readonly config: WriteHotUpdaterConfigResult }> => {
  const config = await writeHotUpdaterConfig(
    scaffold,
    path.join(cwd, HOT_UPDATER_CONFIG_PATH),
  );
  if (config.status === "created") {
    p.log.success(
      `Generated '${HOT_UPDATER_CONFIG_PATH}' file with ${settings} settings.`,
    );
  } else if (config.status === "merged") {
    p.log.success(
      `Updated '${HOT_UPDATER_CONFIG_PATH}' file with ${settings} settings.`,
    );
  } else {
    p.log.warn(
      [
        `Kept existing '${HOT_UPDATER_CONFIG_PATH}' unchanged: ${config.reason}`,
        `Set storage, database, and plugins in its config, as init writes them for ${settings}:`,
        "",
        renderServerSettings(scaffold),
      ].join("\n"),
    );
  }
  return { config };
};

/** What `addSigningSecretToConfigText` did. */
export type AddSigningSecretResult =
  | { readonly status: "added"; readonly text: string }
  /** The config already sets `signing`, which stays as it is. */
  | { readonly status: "kept" }
  /** The file is no `export default defineConfig({ ... })` it can edit. */
  | { readonly status: "unsupported" };

/**
 * The config text with `signing: secret("<name>")` added, and `secret` in
 * its `hot-updater` import, once. A config that sets `signing` in any form,
 * such as 1.1's `{ enabled: true, privateKeyPath }`, is kept.
 */
export const addSigningSecretToConfigText = (
  text: string,
  name: string,
): AddSigningSecretResult => {
  const source = parseConfigSource(text);
  const config = source && findDefineConfigObject(source);
  if (!source || !config) return { status: "unsupported" };
  const { objectExpression } = config;
  if (
    objectExpression.properties.some(
      (property) =>
        property.type === "SpreadElement" ||
        getObjectPropertyName(property) === "signing",
    )
  ) {
    return { status: "kept" };
  }

  const edits: TextEdit[] = [];
  const property = `signing: secret(${JSON.stringify(name)})`;
  const last = objectExpression.properties.at(-1);
  if (!last) {
    edits.push({
      start: objectExpression.start,
      end: objectExpression.end,
      text: `{\n  ${property},\n}`,
    });
  } else {
    const lineStart = text.lastIndexOf("\n", last.start) + 1;
    const indent = /^[ \t]*/u.exec(text.slice(lineStart, last.start))![0];
    const between = text.slice(last.end, objectExpression.end - 1);
    const comma = /^\s*,/u.exec(between);
    // After the last property's line comment, such as `// optional`.
    let at = last.end + (comma?.[0].length ?? 0);
    const lineEnd = text.indexOf("\n", at);
    if (lineEnd !== -1 && text.slice(at, lineEnd).trim().startsWith("//")) {
      at = lineEnd;
    }
    // Listed first: at the same offset, the comma is applied after it, so
    // it lands before it.
    edits.push({ start: at, end: at, text: `\n${indent}${property},` });
    if (!comma) edits.push({ start: last.end, end: last.end, text: "," });
  }

  const hotUpdaterImports = importDeclarationsOf(source).filter(
    (declaration) =>
      declaration.source.value === "hot-updater" &&
      declaration.importKind !== "type",
  );
  const imported = hotUpdaterImports.some((declaration) =>
    declaration.specifiers.some(
      (specifier) =>
        specifier.type === "ImportSpecifier" &&
        specifier.local.name === "secret",
    ),
  );
  if (!imported) {
    const named = hotUpdaterImports.find((declaration) =>
      declaration.specifiers.some(
        (specifier) => specifier.type === "ImportSpecifier",
      ),
    );
    const lastSpecifier = named?.specifiers.at(-1);
    edits.push(
      named && lastSpecifier
        ? { start: lastSpecifier.end, end: lastSpecifier.end, text: ", secret" }
        : { start: 0, end: 0, text: 'import { secret } from "hot-updater";\n' },
    );
  }
  return { status: "added", text: applyTextEdits(text, edits) };
};

/**
 * Adds `signing: secret("<name>")` to `hot-updater.config.ts` in `cwd`, as
 * `addSigningSecretToConfigText` does. Without the file, nothing is written.
 */
export const addSigningSecretToConfig = async (
  cwd: string,
  name: string,
): Promise<AddSigningSecretResult["status"] | "missing"> => {
  const filePath = path.join(cwd, HOT_UPDATER_CONFIG_PATH);
  const text = await readTextFile(filePath);
  if (text === null) return "missing";
  const result = addSigningSecretToConfigText(text, name);
  if (result.status === "added") {
    await fs.writeFile(filePath, result.text, "utf-8");
  }
  return result.status;
};
