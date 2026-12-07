import { describe, expect, test } from "bun:test";

import { validateRegistry } from "./registry-rules";

const entry = (extra: Record<string, unknown> = {}) => ({
    id: "example-plugin",
    name: "Example Plugin",
    version: "1.0.0",
    category: "tools",
    status: "verified",
    artifact: {
        url: "https://github.com/SmileyTatsu/example-plugin/releases/download/v1.0.0/example-plugin-1.0.0.zip",
    },
    ...extra,
});

const errorsFor = (extra: Record<string, unknown>) =>
    validateRegistry({ version: 1, plugins: [entry(extra)] });

const join = (errors: string[]) => errors.join("\n");

describe("registry entries without capabilities", () => {
    test("a plain entry stays valid", () => {
        expect(errorsFor({})).toEqual([]);
    });

    test("empty capability lists are valid", () => {
        expect(errorsFor({ provides: [], requires: [] })).toEqual([]);
    });
});

describe("provides and requires", () => {
    test("accepts the shorthand and object forms together", () => {
        expect(
            errorsFor({
                provides: ["embeddings@2", { id: "acme.sql" }],
                requires: [
                    "acme.text",
                    { capability: "acme.files", version: 2 },
                    { capability: "acme.cache", optional: true },
                ],
            }),
        ).toEqual([]);
    });

    test("accepts a hard requirement on another plugin's capability", () => {
        expect(errorsFor({ requires: ["acme.search@3"] })).toEqual([]);
    });

    test("names the plugin id and the bad value in every error", () => {
        const errors = errorsFor({ provides: ["sql"] });

        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain("plugins[0] ('example-plugin').provides[0]");
        expect(errors[0]).toContain('"sql"');
        expect(errors[0]).toContain("must be namespaced");
    });
});

describe("rejected capability declarations", () => {
    test.each([
        [{ provides: "embeddings" }, "provides must be an array"],
        [{ requires: { capability: "embeddings" } }, "requires must be an array"],
        [{ provides: [42] }, "must be a capability string"],
        [{ requires: [[]] }, "must be a capability string"],
        [{ provides: [{ id: 7 }] }, "must be a capability string"],
        [{ provides: ["sql"] }, "must be namespaced"],
        [{ requires: ["Memory"] }, "not a valid capability id"],
        [{ requires: ["acme."] }, "not a valid capability id"],
        [{ provides: ["acme..sql"] }, "not a valid capability id"],
        [{ provides: [`acme.${"x".repeat(60)}`] }, "not a valid capability id"],
        [{ provides: ["embeddings@x"] }, "whole-number version"],
        [{ provides: ["embeddings@0"] }, "whole-number version"],
        [{ requires: ["embeddings@1@2"] }, 'more than one "@"'],
        [{ provides: [{ id: "embeddings", version: 1.5 }] }, "whole number"],
        [{ requires: [{ capability: "embeddings", version: "1" }] }, "whole number"],
        [{ provides: ["embeddings", "embeddings@2"] }, 'provides "embeddings" again'],
        [{ requires: ["acme.sql", "acme.sql"] }, 'requires "acme.sql" again'],
        [{ requires: [{ capability: "embeddings", optional: "yes" }] }, "true or false"],
        [
            { provides: ["embeddings"], requires: ["embeddings"] },
            "which the same plugin also provides",
        ],
        [
            { provides: ["acme.sql"], requires: [{ capability: "acme.sql", optional: true }] },
            "which the same plugin also provides",
        ],
    ])("rejects %j", (extra, message) => {
        const errors = errorsFor(extra as Record<string, unknown>);

        expect(errors.length).toBeGreaterThan(0);
        expect(join(errors)).toContain(message);
    });

    test("keeps validating the rest of the entry after a capability error", () => {
        const errors = errorsFor({ provides: ["sql"], status: "self-published" });

        expect(join(errors)).toContain("must be namespaced");
        expect(join(errors)).toContain("status must be official or verified");
    });
});

describe("registry shape", () => {
    test("rejects unknown entry keys", () => {
        expect(join(errorsFor({ capabilities: [] }))).toContain(
            "plugins[0].capabilities is not supported",
        );
    });

    test("rejects a payload that is not an object", () => {
        expect(validateRegistry([])).toContain("registry.json must contain an object.");
        expect(validateRegistry({ version: 2, plugins: [] })).toContain(
            "registry.version must be 1.",
        );
    });
});
