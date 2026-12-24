import { installPreviewApi } from "./pages-api.js";

installPreviewApi();
await import("./app.js?v=mobile-dock-2");
