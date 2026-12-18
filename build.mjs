import { build } from "vite";
import { fixture } from "./dist/fixture.js";
for (const mode of ["web", "demo"]) {
  await build({
    root: "web",
    base: "./",
    mode,
    define: { __SAMPLE__: JSON.stringify(mode === "demo" ? fixture() : null) },
    build: {
      outDir: "../dist/" + mode,
      emptyOutDir: true,
      modulePreload: false,
    },
  });
}
