import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer, type PluginOption } from "vite";

export async function createSchedulaServer(plugins: PluginOption[] = []) {
    const server = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        ssr: { noExternal: ["@fesmu/contract"] },
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false, watch: null },
        plugins,
    });
    after(() => server.close());
    return server;
}
