import { ok } from "assert";
import { getTypeScriptApi, setTypeScriptServerPath } from "../../lib/utils/compiler.js";

describe("compiler", () => {
    afterEach(() => {
        setTypeScriptServerPath(undefined);
    });

    it("Rejects a different server path once the compiler has started", () => {
        getTypeScriptApi();
        ok(!setTypeScriptServerPath("./not-tsc"));
    });

    it("Accepts the server path the compiler started with", () => {
        getTypeScriptApi();
        ok(setTypeScriptServerPath(undefined));
        ok(setTypeScriptServerPath(""));
    });
});
