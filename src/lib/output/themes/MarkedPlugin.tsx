import MarkdownIt from "markdown-it";
// @types/markdown-it is busted, this type isn't exported with ESM.
import type md from "markdown-it" with { "resolution-mode": "require" };

import { type CommentDisplayPart, Reflection, ReflectionKind, type RelativeLinkDisplayPart } from "#models";
import { highlight, isLoadedLanguage, isSupportedLanguage, Option, type ValidationOptions } from "#node-utils";
import { assertNever, escapeHtml, i18n, JSX, type TranslatedString } from "#utils";
import type { BundledTheme } from "@gerrit0/mini-shiki";
import { ContextAwareRendererComponent } from "../components.js";
import { MarkdownEvent, type PageEvent, RendererEvent } from "../events.js";
import type { DefaultThemeRenderContext, Renderer } from "../index.js";
import type { RouterTarget } from "../router.js";
import { anchorIcon } from "./default/partials/anchor-icon.js";

type Namable = { name: string; parent?: Namable };
function getFriendlyFullName(target: Namable): string {
    if (target instanceof Reflection) {
        return target.getFriendlyFullName();
    }

    if (target.parent) {
        return target.name;
    }
    const parts: string[] = [target.name];
    let current: Namable = target;
    while (current.parent) {
        parts.unshift(current.name);
        current = current.parent!;
    }
    return parts.join(".");
}

/**
 * Implements markdown and relativeURL helpers for templates.
 * @internal
 */
export class MarkedPlugin extends ContextAwareRendererComponent {
    @Option("lightHighlightTheme")
    accessor lightTheme!: BundledTheme;

    @Option("darkHighlightTheme")
    accessor darkTheme!: BundledTheme;

    @Option("defaultHighlightLanguage")
    accessor defaultHighlightLanguage!: string;

    @Option("markdownItOptions")
    accessor markdownItOptions!: Record<string, unknown>;

    @Option("markdownLinkExternal")
    accessor markdownLinkExternal!: boolean;

    @Option("validation")
    accessor validation!: ValidationOptions;

    private parser?: MarkdownIt;

    private renderedRelativeLinks: {
        source: RouterTarget;
        target: RouterTarget;
        link: RelativeLinkDisplayPart;
    }[] = [];

    /**
     * This needing to be here really feels hacky... probably some nicer way to do this.
     * Revisit in 0.28.
     */
    private renderContext: DefaultThemeRenderContext = null!;
    private lastHeaderSlug = "";

    constructor(owner: Renderer) {
        super(owner);
        this.owner.on(MarkdownEvent.PARSE, this.onParseMarkdown.bind(this));
        this.owner.on(RendererEvent.END, this.onEnd.bind(this));
    }

    /**
     * Highlight the syntax of the given text using Shiki.
     *
     * @param text  The text that should be highlighted.
     * @param lang  The language that should be used to highlight the string.
     * @return A html string with syntax highlighting.
     */
    public getHighlighted(text: string, lang?: string): string {
        lang = lang || this.defaultHighlightLanguage;
        lang = lang.toLowerCase();
        if (!isLoadedLanguage(lang)) {
            if (isSupportedLanguage(lang)) {
                this.application.logger.warn(
                    i18n.unloaded_language_0_not_highlighted_in_comment_for_1(
                        lang,
                        getFriendlyFullName(this.page?.model || { name: "(unknown)" }),
                    ),
                );
            } else {
                this.application.logger.warn(
                    i18n.unsupported_highlight_language_0_not_highlighted_in_comment_for_1(
                        lang,
                        getFriendlyFullName(this.page?.model || { name: "(unknown)" }),
                    ),
                );
            }
            return text;
        }

        return highlight(text, lang);
    }

    /**
     * Parse the given markdown string and return the resulting html.
     *
     * @param input  The markdown string that should be parsed.
     * @returns The resulting html string.
     */
    public parseMarkdown(
        input: string | readonly CommentDisplayPart[],
        page: PageEvent<any>,
        context: DefaultThemeRenderContext,
    ) {
        let markdown = input;
        if (typeof markdown !== "string") {
            markdown = this.displayPartsToMarkdown(page, context, markdown);
        }

        this.renderContext = context;
        const event = new MarkdownEvent(page, markdown, markdown);

        this.owner.trigger(MarkdownEvent.PARSE, event);
        this.renderContext = null!;
        return event.parsedText;
    }

    private displayPartsToMarkdown(
        page: PageEvent<Reflection>,
        context: DefaultThemeRenderContext,
        parts: readonly CommentDisplayPart[],
    ): string {
        const useHtml = !!this.markdownItOptions["html"];
        const result: string[] = [];

        for (const part of parts) {
            switch (part.kind) {
                case "text":
                case "code":
                    result.push(part.text);
                    break;
                case "inline-tag":
                    switch (part.tag) {
                        case "@label":
                        case "@inheritdoc": // Shouldn't happen
                            break; // Not rendered.
                        case "@link":
                        case "@linkcode":
                        case "@linkplain": {
                            if (part.target) {
                                let url: string | undefined;
                                let kindClass: string | undefined;
                                if (typeof part.target === "string") {
                                    url = part.target === "#" ? undefined : part.target;
                                } else if ("id" in part.target) {
                                    // No point in trying to resolve a ReflectionSymbolId at this point, we've already
                                    // tried and failed during the resolution step. Warnings related to those broken links
                                    // have already been emitted.
                                    kindClass = ReflectionKind.classString(part.target.kind);
                                    if (context.router.hasUrl(part.target)) {
                                        url = context.urlTo(part.target);
                                    }

                                    // If we don't have a URL the user probably linked to some deeply nested property
                                    // which doesn't get an assigned URL. We'll walk upwards until we find a reflection
                                    // which has a URL and link to that instead.
                                    if (typeof url === "undefined") {
                                        // Walk upwards to find something we can link to.
                                        let target = part.target.parent!;
                                        while (!context.router.hasUrl(target)) {
                                            target = target.parent!;
                                        }

                                        // We know we'll always end up with a URL here eventually as the
                                        // project always has a URL.
                                        url = context.urlTo(target);

                                        if (this.validation.rewrittenLink) {
                                            this.application.logger.warn(
                                                i18n
                                                    .reflection_0_links_to_1_with_text_2_but_resolved_to_3(
                                                        page.model.getFriendlyFullName(),
                                                        part.target.getFriendlyFullName(),
                                                        part.text,
                                                        target.getFriendlyFullName(),
                                                    ),
                                            );
                                        }
                                    }

                                    // If the url goes to this page, render as `#`
                                    // to go to the top of the page.
                                    if (url == "") {
                                        url = "#";
                                    }
                                }

                                if (useHtml) {
                                    const text = part.tag === "@linkcode" ? `<code>${part.text}</code>` : part.text;
                                    result.push(
                                        url
                                            ? `<a href="${url}"${kindClass ? ` class="${kindClass}"` : ""}>${text}</a>`
                                            : part.text,
                                    );
                                } else {
                                    const text = part.tag === "@linkcode" ? "`" + part.text + "`" : part.text;
                                    result.push(url ? `[${text}](${url})` : text);
                                }
                            } else {
                                result.push(part.text);
                            }
                            break;
                        }
                        default:
                            // Hmm... probably want to be able to render these somehow, so custom inline tags can be given
                            // special rendering rules. Future capability. For now, just render their text.
                            result.push(`{${part.tag} ${part.text}}`);
                            break;
                    }
                    break;
                case "relative-link":
                    switch (typeof part.target) {
                        case "number": {
                            const refl = page.project.files.resolve(part.target, page.model.project);
                            let url: string | undefined;
                            if (typeof refl === "object") {
                                // #3006, this is an unfortunate heuristic. If there is a relative link to the project
                                // the user probably created it by linking to the directory of the project or to
                                // the project's readme. Since the readme doesn't get its own reflection, we can't
                                // reliably disambiguate this and instead will arbitrarily decide to reference the
                                // root index page in this case.
                                if (refl.isProject()) {
                                    url = context.relativeURL("./");
                                } else {
                                    url = context.urlTo(refl);
                                }
                            } else {
                                const fileName = page.project.files.getName(part.target);
                                if (fileName) {
                                    url = context.relativeURL(`media/${fileName}`);
                                }
                            }

                            if (typeof url !== "undefined") {
                                if (part.targetAnchor) {
                                    url += "#" + part.targetAnchor;

                                    if (typeof refl === "object") {
                                        this.renderedRelativeLinks.push({
                                            source: this.page!.model,
                                            target: refl,
                                            link: part,
                                        });
                                    }
                                }
                                result.push(url);
                                break;
                            }
                        }
                        // fall through
                        case "undefined":
                            result.push(part.text);
                            break;
                    }
                    break;
                default:
                    assertNever(part);
            }
        }

        return result.join("");
    }

    private onEnd() {
        for (const { source, target, link } of this.renderedRelativeLinks) {
            const slugger = this.owner.router!.getSlugger(target);
            if (!slugger.hasAnchor(link.targetAnchor!)) {
                this.application.logger.warn(
                    i18n.reflection_0_links_to_1_but_anchor_does_not_exist_try_2(
                        getFriendlyFullName(source),
                        link.text,
                        slugger
                            .getSimilarAnchors(link.targetAnchor!)
                            .map((a) => link.text.replace(/#.*/, "#" + a))
                            .join("\n\t"),
                    ),
                );
            }
        }

        // In case we're in watch mode
        this.renderedRelativeLinks = [];
    }

    /**
     * Triggered before the renderer starts rendering a project.
     *
     * @param event  An event object describing the current render operation.
     */
    protected override onBeginRenderer(event: RendererEvent) {
        super.onBeginRenderer(event);
        this.setupParser();
    }

    private getSlugger() {
        return this.owner.router!.getSlugger(this.page!.model);
    }

    /**
     * Creates an object with options that are passed to the markdown parser.
     *
     * @returns The options object for the markdown parser.
     */
    private setupParser() {
        this.parser = MarkdownIt({
            ...this.markdownItOptions,
            highlight: (code, lang) => {
                code = this.getHighlighted(code, lang);
                code = code.replace(/\n$/, "") + "\n";

                if (!lang) {
                    return `<pre><code>${code}</code><button>${i18n.theme_copy()}</button></pre>\n`;
                }

                return `<pre><code class="${
                    escapeHtml(lang)
                }">${code}</code><button type="button">${i18n.theme_copy()}</button></pre>\n`;
            },
        });

        githubAlertMarkdownPlugin(this.parser);

        const loader = this.application.options.getValue("markdownItLoader");
        loader(this.parser);

        function defaultRender(
            tokens: md.Token[],
            idx: number,
            options: md.Options,
            _env: any,
            self: md.Renderer,
        ): string {
            return self.renderToken(tokens, idx, options);
        }

        // Add anchor links for headings in readme, and add them to the "On this page" section
        const headingOpenRenderer = this.parser.renderer.rules["heading_open"] || defaultRender;
        this.parser.renderer.rules["heading_open"] = (tokens, idx, options, env, self) => {
            const token = tokens[idx];
            const content = getTokenTextContent(tokens[idx + 1]);
            const level = token.markup.length;

            const slug = this.getSlugger().slug(content);
            this.lastHeaderSlug = slug;

            this.page!.pageHeadings.push({
                link: `#${slug}`,
                text: content,
                level,
            });

            token.attrSet("id", slug);
            token.attrSet("class", "tsd-anchor-link");

            return headingOpenRenderer(tokens, idx, options, env, self);
        };

        const headingCloseRenderer = this.parser.renderer.rules["heading_close"] || defaultRender;
        this.parser.renderer.rules["heading_close"] = (...args) => {
            return `${JSX.renderElement(anchorIcon(this.renderContext, this.lastHeaderSlug))}${
                headingCloseRenderer(...args)
            }`;
        };

        const linkOpenRenderer = this.parser.renderer.rules["link_open"] || defaultRender;
        this.parser.renderer.rules["link_open"] = (tokens, idx, options, env, self) => {
            const token = tokens[idx];
            const href = token.attrGet("href");
            if (href) {
                // Note: This doesn't catch @link tags to reflections as those
                // will be relative links. This will likely have to change with
                // the introduction of support for customized routers whenever
                // that becomes a real thing.
                if (
                    this.markdownLinkExternal &&
                    /^https?:\/\//i.test(href) &&
                    !(href + "/").startsWith(this.hostedBaseUrl)
                ) {
                    token.attrSet("target", "_blank");
                    const classes = token.attrGet("class")?.split(" ") || [];
                    classes.push("external");
                    token.attrSet("class", classes.join(" "));
                }

                token.attrSet("href", href);
            }

            return linkOpenRenderer(tokens, idx, options, env, self);
        };

        // Don't need custom rendering here as this is a TypeDoc-provided rule name
        this.parser.renderer.rules["alert_open"] = (tokens, idx) => {
            const icon = this.renderContext.icons[tokens[idx].attrGet("icon") as AlertIconName];
            const iconHtml = JSX.renderElement(icon());

            return `<div class="${tokens[idx].attrGet("class")}"><div class="tsd-alert-title">${iconHtml}<span>${
                tokens[idx].attrGet("alert")
            }</span></div>`;
        };
    }

    /**
     * Triggered when {@link MarkedPlugin} parses a markdown string.
     *
     * @param event
     */
    onParseMarkdown(event: MarkdownEvent) {
        event.parsedText = this.parser!.render(event.parsedText);
    }
}

function getTokenTextContent(token: md.Token): string {
    // If there are children, we want their text content, not the full text content
    if (token.children) {
        return token.children.map(getTokenTextContent).join("");
    }

    // If this is a simple text fragment, use its content
    if (token.type === "text") {
        return token.content;
    }

    // Otherwise this is some type of metadata token (e.g. header_open)
    // or a HTML tag token. Don't include it in the text content.
    return "";
}

const kindNames = ["note", "tip", "important", "warning", "caution"];
const iconNames = ["alertNote", "alertTip", "alertImportant", "alertWarning", "alertCaution"] as const;
type AlertIconName = (typeof iconNames)[number];
const kindTranslations: Array<() => TranslatedString> = [
    () => i18n.alert_note(),
    () => i18n.alert_tip(),
    () => i18n.alert_important(),
    () => i18n.alert_warning(),
    () => i18n.alert_caution(),
];

function githubAlertMarkdownPlugin(md: MarkdownIt) {
    md.core.ruler.after("block", "typedoc-github-alert-plugin", (state) => {
        const bqStarts: number[] = [];

        for (let i = 0; i < state.tokens.length; ++i) {
            const token = state.tokens[i];
            if (token.type === "blockquote_open") {
                bqStarts.push(i);
            } else if (token.type === "blockquote_close") {
                if (bqStarts.length === 1) {
                    checkForAlert(state.tokens, bqStarts[0], i);
                }
                bqStarts.pop();
            }
        }
    });
}

function checkForAlert(tokens: md.Token[], start: number, end: number) {
    let alertKind = -1;

    // Search for the first "inline" token. That will be the blockquote text.
    for (let i = start; i < end; ++i) {
        if (tokens[i].type === "inline") {
            // Check for `[!NOTE]`
            const kindString = tokens[i].content.match(/^\[!(\w+)\]/);
            const kindIndex = kindNames.indexOf(kindString?.[1].toLowerCase() || "");
            if (kindIndex !== -1) {
                tokens[i].content = tokens[i].content.substring(kindString![0].length);
                alertKind = kindIndex;
            }
            break;
        }
    }

    // If we found an alert, then replace the blockquote_open and blockquote_close tokens with
    // alert_open and alert_close tokens that can be rendered specially.
    if (alertKind === -1) return;

    tokens[start].type = "alert_open";
    tokens[start].tag = "div";
    tokens[start].attrPush(["class", `tsd-alert tsd-alert-${kindNames[alertKind]}`]);
    tokens[start].attrPush(["alert", kindTranslations[alertKind]()]);
    tokens[start].attrPush(["icon", iconNames[alertKind]]);

    tokens[end].type = "alert_close";
    tokens[end].tag = "div";
}
