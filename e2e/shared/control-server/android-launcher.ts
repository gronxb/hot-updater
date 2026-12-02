/** Open the installed package's declared launcher, including activity aliases. */
export function startAndroidLauncher(
  appId: string,
  launchArguments: readonly string[],
  shell: (args: string[]) => string,
): string {
  if (!/^[A-Za-z][A-Za-z0-9_.]*$/u.test(appId))
    throw new Error(`Invalid Android application ID: ${appId}`);
  const intent = [
    "-a",
    "android.intent.action.MAIN",
    "-c",
    "android.intent.category.LAUNCHER",
  ];
  const component = shell([
    "cmd",
    "package",
    "resolve-activity",
    "--brief",
    ...intent,
    "-p",
    appId,
  ])
    .trim()
    .split(/\r?\n/)
    .at(-1);
  if (
    !component?.startsWith(`${appId}/`) ||
    !/^[\w.]+\/[\w.$]+$/u.test(component)
  ) {
    throw new Error(
      `No launcher activity resolved for ${appId}: ${component || "(empty response)"}`,
    );
  }

  // adb shell joins its arguments before sending them to the device shell.
  // Quote the component (an alias may contain $) and runtime arguments.
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const output = shell([
    "am",
    "start",
    "-W",
    ...intent,
    "-n",
    quote(component),
    ...launchArguments.map(quote),
  ]);
  const failure = /^Error(?::| type \d+).*$/mu.exec(output);
  if (failure) throw new Error(`Could not launch ${component}: ${failure[0]}`);
  return output;
}
