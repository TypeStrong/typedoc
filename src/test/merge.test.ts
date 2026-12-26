import { deepStrictEqual as equal, ok } from "assert";
import { join } from "path";
import ts from "typescript";
import {
    Application,
    EntryPointStrategy,
    normalizePath,
    ReferenceType,
    Reflection,
    ReflectionSymbolId,
    TSConfigReader,
} from "../lib/index.js";
import { tempdirProject } from "./fs-fixture-builder.js";
import { getConverterBase } from "./programs.js";
import { TestLogger } from "./TestLogger.js";
import { query } from "./utils.js";

const base = getConverterBase();

function emitDeclarations(cwd: string) {
    const program = ts.createProgram([join(cwd, "lib/index.ts")], {
        types: [],
        lib: ["lib.es5.d.ts"],
        declaration: true,
        declarationMap: true,
        emitDeclarationOnly: true,
        outDir: join(cwd, "lib/dist"),
    });
    ok(!program.emit().emitSkipped);
}

describe("Merging projects", () => {
    it("Handles multiple projects", async () => {
        const app = await Application.bootstrap({
            entryPointStrategy: EntryPointStrategy.Merge,
            entryPoints: [
                normalizePath(join(base, "alias/specs.json")),
                normalizePath(join(base, "class/*specs.json")),
            ],
            projectDocuments: [],
            name: "typedoc",
        });
        const logger = new TestLogger();
        app.logger = logger;

        const project = await app.convert();
        logger.expectNoOtherMessages();

        equal(project?.name, "typedoc");
        equal(
            project.children?.map((c) => c.name),
            ["alias", "class"],
        );

        const crossRef = query(project, "alias.MergedCrossReference");
        const testClass = query(project, "class.class.TestClass");
        ok(crossRef.type instanceof ReferenceType);

        ok(
            testClass === crossRef.type.reflection,
            "Cross project reference did not work",
        );
        const link = crossRef.comment?.summary[0];
        equal(link?.kind, "inline-tag" as const);
        equal(link.target, testClass, "Cross project link did not work");
    });

    it("Resolves links to object literal members across packages (#3045)", async () => {
        using fixture = tempdirProject();
        const tsconfig = { compilerOptions: { types: [], lib: ["es5"], skipLibCheck: true }, files: ["index.ts"] };
        fixture.addFiles({
            "lib/package.json": { name: "lib" },
            "lib/tsconfig.json": tsconfig,
            "lib/index.ts": `
                export const First = { value: 1, direct: 2, mapped: 0 } as const;
                export const Second = { value: 2 };
                export interface Second { value: string }
                export const Third: { value: number; Red: number; who: string } = { value: 3, Red: 4, who: "third" };
                /** @hidden */
                export const Hidden = { who: "hidden", value: 0 };
                /** @enum */
                export const Colours = { Red: 1 } as const;
                /** @namespace */
                export const Box = { value: 1 };
            `,
            "app/package.json": { name: "app" },
            "app/tsconfig.json": tsconfig,
            "app/index.ts": `
                import { First, Second as Alias, Third, Hidden, Colours, Box } from "../lib/dist/index.js";
                const unrelated = { who: "local" };
                export { unrelated as Hidden };
                /**
                 * {@linkcode First.direct} {@linkcode First.value} {@linkcode Alias.value | alias}
                 * {@link Colours.Red} {@link Box.value} {@link Third.value}
                 * {@link First.mapped} {@link Hidden.who} {@link Hidden.value}
                 */
                export const result = First.value + Alias.value;
            `,
        });
        fixture.write();
        emitDeclarations(fixture.cwd);

        const app = await Application.bootstrap({
            entryPointStrategy: EntryPointStrategy.Packages,
            entryPoints: [normalizePath(join(fixture.cwd, "lib")), normalizePath(join(fixture.cwd, "app"))],
            packageOptions: { entryPoints: ["index.ts"], disableSources: true },
            externalSymbolLinkMappings: { lib: { "__type.mapped": "https://example.com/legacy" } },
        }, [new TSConfigReader()]);
        const logger = new TestLogger();
        app.logger = logger;
        const project = await app.convert();
        ok(project);
        const links = query(project, "app.result").comment!.summary.filter(part => part.kind === "inline-tag");
        equal(
            links.slice(0, 6).map(link => link.target instanceof Reflection ? link.target.getFullName() : undefined),
            [
                "lib.First.__type.direct",
                "lib.First.__type.value",
                "lib.Second.__type.value",
                "lib.Colours.Red",
                "lib.Box.value",
                "lib.Third.__type.value",
            ],
        );
        equal(links[2].text, "alias");
        equal(links[6].target, "https://example.com/legacy");
        ok(links[7].target instanceof ReflectionSymbolId);
        ok(links[8].target instanceof ReflectionSymbolId);
        equal(project.getSymbolIdFromReflection(query(project, "lib.First.value"))?.qualifiedName, "__object.value");
        equal(project.getSymbolIdFromReflection(query(project, "lib.Third.value"))?.qualifiedName, "__type.value");
        app.validate(project);
        logger.expectMessage('warn: *links to "Hidden.who" which was resolved but is not included*');
        logger.expectMessage('warn: *links to "Hidden.value" which was resolved but is not included*');
        logger.expectNoMessage("warn: *");
    });

    it("Checks the source of re-exported object members before merging (#3045)", async () => {
        using fixture = tempdirProject();
        fixture.addFiles({
            "lib/package.json": { name: "lib" },
            "lib/index.ts": "export const First = { value: 1 }, Second = { value: 2 };",
            "lib/other.ts": "export const Second = { value: 3 };",
            "app/package.json": { name: "app" },
            "app/tsconfig.json": { compilerOptions: { types: [], lib: ["es5"] }, files: ["index.ts"] },
            "app/index.ts": `
                import type { First, Second } from "../lib/dist/index.js";
                export { First } from "../lib/index.js";
                export { Second } from "../lib/other.js";
                /** {@link First.value} {@link Second.value} */
                export type Result = typeof First.value;
            `,
        });
        fixture.write();
        emitDeclarations(fixture.cwd);

        const app = await Application.bootstrap({
            entryPoints: [normalizePath(join(fixture.cwd, "app/index.ts"))],
            tsconfig: join(fixture.cwd, "app/tsconfig.json"),
            disableSources: true,
        }, [new TSConfigReader()]);
        const logger = new TestLogger();
        app.logger = logger;
        const project = await app.convert();
        ok(project);
        const links = query(project, "Result").comment!.summary.filter(part => part.kind === "inline-tag");
        ok(links[0].target === query(project, "First.value"));
        ok(links[1].target instanceof ReflectionSymbolId);
        app.validate(project);
        logger.expectMessage('warn: *links to "Second.value" which was resolved but is not included*');
        logger.expectNoMessage("warn: *");
    });
});
