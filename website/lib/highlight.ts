import { createCssVariablesTheme, createHighlighter } from "shiki";

// Colours come from globals.css, so one output fits both the light and the dark theme.
const theme = createCssVariablesTheme({ name: "cubby", variablePrefix: "--code-" });
const highlighter = createHighlighter({ themes: [theme], langs: ["js", "ts", "json", "sh", "nginx"] });

export async function highlight(code: string, lang = "text"): Promise<string> {
  const shiki = await highlighter;
  const known = shiki.getLoadedLanguages().includes(lang);
  return shiki.codeToHtml(code.trim(), { lang: known ? lang : "text", theme: "cubby" });
}
