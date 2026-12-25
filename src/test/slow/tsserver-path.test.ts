import { deepStrictEqual as equal } from "assert";
import { spawnSync } from "child_process";
import { chmodSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { readFile, TYPEDOC_ROOT } from "#node-utils";
import { type ProjectAPI, tempdirProject } from "../fs-fixture-builder.js";

const tsc = join(fileURLToPath(import.meta.resolve("typescript/package.json")), "../bin/tsc");
const cli = join(TYPEDOC_ROOT, "src/lib/cli.ts");

describe("tsserverPath", () => {
    let project: ProjectAPI;

    before(function () {
        // Windows cannot spawn scripts as executables
        if (process.platform === "win32") this.skip();
    });

    beforeEach(() => {
        // Outside of the repo so that TypeDoc's own tsconfig.json isn't discovered
        project = tempdirProject({ name: "typedoc-tsserver-", rootDir: tmpdir() });
        for (const name of ["root-tsc", "other-tsc"]) {
            project.addFile(
                name,
                `#!/bin/sh\necho ${name} >> "$(dirname "$0")/started.log"\nexec "${process.execPath}" "${tsc}" "$@"\n`,
            );
        }
    });

    afterEach(() => {
        project.rm();
    });

    function addSource(dir: string) {
        project.addJsonFile(join(dir, "tsconfig.json"), {
            compilerOptions: { types: [] },
            files: ["index.ts"],
        });
        project.addFile(join(dir, "index.ts"), "export const a = 1;");
    }

    function run(script: string, ...args: string[]) {
        project.write();
        chmodSync(join(project.cwd, "root-tsc"), 0o755);
        chmodSync(join(project.cwd, "other-tsc"), 0o755);

        const env: NodeJS.ProcessEnv = {
            ...process.env,
            TSX_TSCONFIG_PATH: join(TYPEDOC_ROOT, ".config/tsconfig.mocha.json"),
        };
        delete env["TYPEDOC_TSSERVER_PATH"];

        const result = spawnSync(
            process.execPath,
            ["--import", import.meta.resolve("tsx"), "--conditions=typedoc-ts", script, ...args],
            { cwd: project.cwd, encoding: "utf-8", env },
        );
        const output = result.stdout + result.stderr;
        equal(result.status, 0, output);
        equal(output.includes("tsserverPath option"), false, output);
        return readFile(join(project.cwd, "started.log")).trim().split("\n");
    }

    const packagesArgs = ["--entryPointStrategy", "packages", "--entryPoints", "pkg", "--emit", "none"];

    it("Ignores a path set in a package's package.json", () => {
        addSource("pkg");
        project.addJsonFile("pkg/package.json", {
            name: "pkg",
            typedocOptions: { entryPoints: ["index.ts"], tsserverPath: "../other-tsc" },
        });

        equal(run(cli, ...packagesArgs, "--tsserverPath", "./root-tsc"), ["root-tsc"]);
    });

    it("Ignores a path set in a package's typedoc.json", () => {
        addSource("pkg");
        project.addJsonFile("pkg/package.json", { name: "pkg" });
        project.addJsonFile("pkg/typedoc.json", { entryPoints: ["index.ts"], tsserverPath: "../other-tsc" });

        equal(run(cli, ...packagesArgs, "--tsserverPath", "./root-tsc"), ["root-tsc"]);
    });

    it("Prefers the command line over config files", () => {
        addSource("");
        project.addJsonFile("typedoc.json", { entryPoints: ["index.ts"], tsserverPath: "./other-tsc" });

        equal(run(cli, "--emit", "none", "--tsserverPath", "./root-tsc"), ["root-tsc"]);
    });

    it("Uses the config file if not set on the command line", () => {
        addSource("");
        project.addJsonFile("typedoc.json", { entryPoints: ["index.ts"], tsserverPath: "./other-tsc" });

        equal(run(cli, "--emit", "none"), ["other-tsc"]);
    });

    for (const method of ["bootstrap", "bootstrapWithPlugins"]) {
        it(`Prefers options passed to ${method} over config files`, () => {
            addSource("");
            project.addJsonFile("typedoc.json", { tsserverPath: "./other-tsc" });
            project.addFile(
                "run.mjs",
                `import { Application } from ${
                    JSON.stringify(pathToFileURL(join(TYPEDOC_ROOT, "src/lib/index.ts")).href)
                };
                await Application.${method}({ tsserverPath: "./root-tsc" });
                process.exit();`,
            );

            equal(run(join(project.cwd, "run.mjs")), ["root-tsc"]);
        });
    }
});
