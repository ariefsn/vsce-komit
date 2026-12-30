import typescriptEslint from "typescript-eslint";

export default [{
    files: ["**/*.ts"],
}, {
    plugins: {
        "@typescript-eslint": typescriptEslint.plugin,
    },

    languageOptions: {
        parser: typescriptEslint.parser,
        ecmaVersion: 2022,
        sourceType: "module",
    },

    rules: {
        "@typescript-eslint/naming-convention": ["warn", {
            selector: "import",
            format: ["camelCase", "PascalCase"],
        }],

        curly: "warn",
        eqeqeq: "warn",
        "no-throw-literal": "warn",
        semi: "warn",
        // Counts comments and blank lines too: it is about what fits in a reader's head.
        "max-lines": ["error", 300],
    },
}, {
    // The layers the command line also uses. They must work without a panel,
    // a dialog or an agent.
    files: ["src/core/**/*.ts", "src/git/**/*.ts", "src/generate/**/*.ts", "src/providers/**/*.ts", "src/forge/**/*.ts"],
    rules: {
        "no-restricted-imports": ["error", {
            patterns: [{
                regex: "^(\\.\\./)+(panel|ui|agent|cli|webview)(/|$)",
                message: "Lower layers must not depend on the panel, dialogs, agents or the command line.",
            }],
        }],
    },
}, {
    // Dialogs work in a terminal too, but the panel does not.
    files: ["src/cli/**/*.ts"],
    rules: {
        "no-restricted-imports": ["error", {
            patterns: [{
                regex: "^(\\.\\./)+(panel|webview)(/|$)",
                message: "The command line has no panel.",
            }],
        }],
    },
}, {
    // Runs in the browser. It may share types with the extension, but no code.
    files: ["src/webview/**/*.ts"],
    rules: {
        "@typescript-eslint/no-restricted-imports": ["error", {
            patterns: [{
                regex: "^(\\.\\./)+(core|git|generate|providers|forge|agent|panel|ui|cli)/",
                allowTypeImports: true,
                message: "The webview can only import types from the extension.",
            }],
        }],
    },
}];