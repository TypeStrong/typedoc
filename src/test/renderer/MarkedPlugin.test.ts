import { deepStrictEqual as equal } from "assert";
import { Application, PageEvent, ProjectReflection, RendererEvent } from "typedoc";
import { loadTestHighlighter } from "#node-utils";
import type { DefaultThemeRenderContext } from "../../lib/output/index.js";

describe("MarkedPlugin", () => {
    before(() => {
        loadTestHighlighter();
    });

    async function setupMarkedPlugin(defaultHighlightLanguage?: string) {
        const app = await Application.bootstrap(
            defaultHighlightLanguage ? { defaultHighlightLanguage } : {},
        );
        const project = new ProjectReflection("test", app.files);
        const rendererEvent = new RendererEvent(app.options.getValue("out"), project, []);
        app.renderer.trigger(RendererEvent.BEGIN, rendererEvent);

        const page = new PageEvent<ProjectReflection>(project);
        page.project = project;

        return { app, page, markedPlugin: app.renderer.markedPlugin };
    }

    it("Uses defaultHighlightLanguage for plain fenced code blocks", async () => {
        const { page, markedPlugin } = await setupMarkedPlugin("text");

        const calls: Array<{ text: string; lang: string | undefined }> = [];
        const original = markedPlugin.getHighlighted.bind(markedPlugin);
        markedPlugin.getHighlighted = (text: string, lang?: string) => {
            calls.push({ text, lang });
            return original(text, lang);
        };

        const html = markedPlugin.parseMarkdown(
            "```\n<b>plain</b>\n```\n\n```ts\n<b>ts</b>\n```",
            page,
            null as unknown as DefaultThemeRenderContext,
        );

        equal(calls, [
            { text: "<b>plain</b>\n", lang: "" },
            { text: "<b>ts</b>\n", lang: "ts" },
        ]);
        // Plaintext highlighting escapes HTML entities, whereas TestHighlighter returns code unchanged.
        equal(
            html,
            "<pre><code>&lt;b&gt;plain&lt;/b&gt;\n</code><button>Copy</button></pre>\n\n" +
                '<pre><code class="ts"><b>ts</b>\n</code><button type="button">Copy</button></pre>\n\n',
        );
    });

    it("Defaults to typescript when defaultHighlightLanguage is not specified", async () => {
        const { markedPlugin } = await setupMarkedPlugin();

        equal(markedPlugin.defaultHighlightLanguage, "typescript");
        // Under TestHighlighter, typescript routes through TestHighlighter.highlight (returns input unchanged),
        // rather than plaintext escaping.
        equal(markedPlugin.getHighlighted("<b>ts</b>"), "<b>ts</b>");
    });

    it("Uses configured defaultHighlightLanguage when getHighlighted is called without lang", async () => {
        const { markedPlugin } = await setupMarkedPlugin("text");

        equal(markedPlugin.defaultHighlightLanguage, "text");
        equal(markedPlugin.getHighlighted("<b>plain</b>"), "&lt;b&gt;plain&lt;/b&gt;");
        equal(markedPlugin.getHighlighted("<b>ts</b>", "ts"), "<b>ts</b>");
    });
});
