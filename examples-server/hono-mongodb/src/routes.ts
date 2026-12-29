import { Hono } from "hono";
import { bearerAuth } from "hono/bearer-auth";
import { mount } from "hono/mount";

import { hotUpdater } from "./db.js";

const app = new Hono();
const adminToken = process.env.HOT_UPDATER_ADMIN_TOKEN;

if (!adminToken) throw new Error("HOT_UPDATER_ADMIN_TOKEN is required.");

app.use("/hot-updater/admin/*", bearerAuth({ token: adminToken }));
app.all("/hot-updater/admin/*", mount(hotUpdater.handlers.admin));
app.all("/hot-updater/*", mount(hotUpdater.handlers.client));

export default app;
