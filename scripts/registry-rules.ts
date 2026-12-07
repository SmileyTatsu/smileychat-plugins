/**
 * Registry validation rules, used by `bun run validate` and the tests.
 *
 * Entries may declare plugin capabilities:
 *
 * - `provides`: capabilities the artifact registers at runtime, for example
 *   `"embeddings@1"` or `{ "id": "acme.sql", "version": 1 }`.
 * - `requires`: capabilities the artifact needs, for example
 *   `"embeddings@1"` or `{ "capability": "acme.cache", "optional": true }`.
 *   A requirement is hard unless it says `"optional": true`.
 *
 * These rules mirror `parseCapabilityDeclarations` in the app
 * (`src/lib/plugins/capabilities.ts`): capability ids, whole-number versions,
 * duplicates and provide/require conflicts are rejected here so a malformed
 * entry fails review instead of failing in the Store.
 *
 * A malformed value is always an error, never silently dropped: an entry that
 * quietly lost a hard requirement would tell the Store the wrong thing.
 */

export type RegistryPayload = {
    version?: unknown;
    plugins?: unknown;
};

type RegistryPlugin = Record<string, unknown>;

const categories = new Set([
    "interface",
    "input-output",
    "automation",
    "connections",
    "tools",
    "memory-lore",
    "other",
]);
const statuses = new Set(["official", "verified"]);
const allowedRootKeys = new Set(["version", "plugins"]);
const allowedPluginKeys = new Set([
    "id",
    "name",
    "description",
    "version",
    "author",
    "category",
    "status",
    "repository",
    "permissions",
    "provides",
    "requires",
    "apiVersion",
    "minAppVersion",
    "artifact",
]);
const allowedArtifactKeys = new Set(["url"]);

/** Mirrors the app's plugin API contract; bump both together. */
const maxPluginApiVersion = 1;
const versionPattern = /^v?\d+(\.\d+){0,2}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/**
 * Capabilities SmileyChat defines itself; every other capability id needs a
 * dot. Mirrors WELL_KNOWN_CAPABILITIES in the app's capabilities module.
 */
const wellKnownCapabilities = new Set(["embeddings"]);
const capabilityIdPattern = /^[a-z][a-z0-9]*(?:[-.][a-z0-9]+)*$/;
const maxCapabilityIdLength = 64;

/** Validates a parsed registry.json; returns one message per problem. */
export function validateRegistry(value: unknown): string[] {
    const errors: string[] = [];

    if (!value || typeof value !== "object" || Array.isArray(value)) {
        errors.push("registry.json must contain an object.");
        return errors;
    }

    const registry = value as RegistryPayload;
    validateAllowedKeys(registry as Record<string, unknown>, allowedRootKeys, "registry", errors);

    if (registry.version !== 1) {
        errors.push("registry.version must be 1.");
    }

    if (!Array.isArray(registry.plugins)) {
        errors.push("registry.plugins must be an array.");
        return errors;
    }

    const seenIds = new Set<string>();

    registry.plugins.forEach((entry, index) => {
        const label = `plugins[${index}]`;
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            errors.push(`${label} must be an object.`);
            return;
        }

        validatePlugin(entry as RegistryPlugin, label, seenIds, errors);
    });

    return errors;
}

function validatePlugin(
    plugin: RegistryPlugin,
    label: string,
    seenIds: Set<string>,
    errors: string[],
) {
    validateAllowedKeys(plugin, allowedPluginKeys, label, errors);

    const id = requireString(plugin.id, `${label}.id`, errors);
    const prefix = id ? `${label} ('${id}')` : label;

    if (id) {
        if (!/^[A-Za-z0-9._-]+$/.test(id) || id === "." || id === "..") {
            errors.push(`${label}.id must be a non-empty folder-safe plugin ID.`);
        }
        if (seenIds.has(id)) {
            errors.push(`${label}.id '${id}' is duplicated.`);
        }
        seenIds.add(id);
    }

    requireString(plugin.name, `${label}.name`, errors);
    requireString(plugin.version, `${label}.version`, errors);
    optionalString(plugin.description, `${label}.description`, errors);
    optionalString(plugin.author, `${label}.author`, errors);

    const category = requireString(plugin.category, `${label}.category`, errors);
    if (category && !categories.has(category)) {
        errors.push(`${label}.category '${category}' is not supported.`);
    }

    const status = requireString(plugin.status, `${label}.status`, errors);
    if (status && !statuses.has(status)) {
        errors.push(`${label}.status must be official or verified.`);
    }

    if (plugin.repository !== undefined) {
        const repository = requireString(plugin.repository, `${label}.repository`, errors);
        if (repository && !isHttpsUrl(repository)) {
            errors.push(`${label}.repository must be an HTTPS URL.`);
        }
    }

    validatePermissions(plugin.permissions, `${label}.permissions`, errors);
    const provided = validateProvides(plugin.provides, prefix, errors);
    validateRequires(plugin.requires, prefix, provided, errors);
    validateApiVersion(plugin.apiVersion, `${label}.apiVersion`, errors);

    if (plugin.minAppVersion !== undefined) {
        const minAppVersion = requireString(
            plugin.minAppVersion,
            `${label}.minAppVersion`,
            errors,
        );
        if (minAppVersion && !versionPattern.test(minAppVersion)) {
            errors.push(`${label}.minAppVersion must look like 1.2.0.`);
        }
    }

    validateArtifact(plugin.artifact, `${label}.artifact`, errors);
}

function validatePermissions(value: unknown, label: string, errors: string[]) {
    if (value === undefined) {
        return;
    }

    if (!Array.isArray(value)) {
        errors.push(`${label} must be an array of strings.`);
        return;
    }

    if (value.length > 32) {
        errors.push(`${label} lists more than 32 permissions.`);
    }

    const seen = new Set<string>();

    value.forEach((permission, index) => {
        const entry = requireString(permission, `${label}[${index}]`, errors);

        if (!entry) {
            return;
        }

        if (entry.length > 64) {
            errors.push(`${label}[${index}] is longer than 64 characters.`);
        }

        if (seen.has(entry)) {
            errors.push(`${label}[${index}] '${entry}' is duplicated.`);
        }

        seen.add(entry);
    });
}

/** Capability ids this entry provides, for the provide/require conflict check. */
function validateProvides(value: unknown, prefix: string, errors: string[]): Set<string> {
    const provided = new Set<string>();

    if (value === undefined) {
        return provided;
    }

    if (!Array.isArray(value)) {
        errors.push(`${prefix}.provides must be an array of capability strings or objects.`);
        return provided;
    }

    value.forEach((entry, index) => {
        const label = `${prefix}.provides[${index}]`;
        const id = parseProvidedCapability(entry, label, errors);

        if (!id) {
            return;
        }

        if (provided.has(id)) {
            errors.push(`${label} provides "${id}" again; list each capability once.`);
            return;
        }

        provided.add(id);
    });

    return provided;
}

function parseProvidedCapability(
    entry: unknown,
    label: string,
    errors: string[],
): string | undefined {
    let id: string;

    if (typeof entry === "string") {
        const reference = parseCapabilityReference(entry);

        if ("error" in reference) {
            errors.push(`${label} has an invalid capability: ${reference.error}`);
            return undefined;
        }

        id = reference.id;
    } else if (isRecord(entry) && typeof entry.id === "string") {
        id = entry.id.trim();

        if (entry.version !== undefined && !isCapabilityVersion(entry.version)) {
            errors.push(
                `${label} version for "${id}" must be a whole number of 1 or higher.`,
            );
            return undefined;
        }
    } else {
        errors.push(
            `${label} must be a capability string such as "acme.sql@1" or an object { "id", "version" }.`,
        );
        return undefined;
    }

    const idError = capabilityIdError(id);

    if (idError) {
        errors.push(`${label} has an invalid capability id: ${idError}`);
        return undefined;
    }

    return id;
}

function validateRequires(
    value: unknown,
    prefix: string,
    provided: Set<string>,
    errors: string[],
) {
    if (value === undefined) {
        return;
    }

    if (!Array.isArray(value)) {
        errors.push(`${prefix}.requires must be an array of capability strings or objects.`);
        return;
    }

    const seen = new Set<string>();

    value.forEach((entry, index) => {
        const label = `${prefix}.requires[${index}]`;
        const capability = parseRequiredCapability(entry, label, errors);

        if (!capability) {
            return;
        }

        if (seen.has(capability)) {
            errors.push(`${label} requires "${capability}" again; list each capability once.`);
            return;
        }

        seen.add(capability);

        if (provided.has(capability)) {
            errors.push(
                `${label} requires "${capability}", which the same plugin also provides.`,
            );
        }
    });
}

function parseRequiredCapability(
    entry: unknown,
    label: string,
    errors: string[],
): string | undefined {
    let capability: string;

    if (typeof entry === "string") {
        const reference = parseCapabilityReference(entry);

        if ("error" in reference) {
            errors.push(`${label} has an invalid capability: ${reference.error}`);
            return undefined;
        }

        capability = reference.id;
    } else if (isRecord(entry) && typeof entry.capability === "string") {
        capability = entry.capability.trim();

        if (entry.version !== undefined && !isCapabilityVersion(entry.version)) {
            errors.push(
                `${label} version for "${capability}" must be a whole number of 1 or higher.`,
            );
            return undefined;
        }

        if (entry.optional !== undefined && typeof entry.optional !== "boolean") {
            errors.push(`${label} "optional" for "${capability}" must be true or false.`);
            return undefined;
        }
    } else {
        errors.push(
            `${label} must be a capability string such as "acme.sql@1" or an object { "capability", "version", "optional" }.`,
        );
        return undefined;
    }

    const idError = capabilityIdError(capability);

    if (idError) {
        errors.push(`${label} has an invalid capability id: ${idError}`);
        return undefined;
    }

    return capability;
}

/** `embeddings@1` means capability id `embeddings` at version 1. */
function parseCapabilityReference(text: string): { id: string; version: number } | { error: string } {
    const [id, suffix, ...rest] = text.trim().split("@");

    if (rest.length > 0) {
        return { error: `"${text}" has more than one "@".` };
    }

    if (suffix === undefined) {
        return { id, version: 1 };
    }

    if (!/^[1-9][0-9]*$/.test(suffix)) {
        return {
            error: `"${text}" needs a whole-number version after "@", such as "${id}@1".`,
        };
    }

    return { id, version: Number(suffix) };
}

function capabilityIdError(id: string): string | undefined {
    if (!id || id.length > maxCapabilityIdLength || !capabilityIdPattern.test(id)) {
        return `"${id}" is not a valid capability id. Use lowercase letters, digits, "-" and ".", for example "acme.sql".`;
    }

    if (!id.includes(".") && !wellKnownCapabilities.has(id)) {
        return `"${id}" is not a SmileyChat capability. Third-party capabilities must be namespaced, for example "acme.${id}".`;
    }

    return undefined;
}

function isCapabilityVersion(value: unknown) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function validateApiVersion(value: unknown, label: string, errors: string[]) {
    if (value === undefined) {
        return;
    }

    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
        errors.push(`${label} must be a whole number of 1 or higher.`);
        return;
    }

    if (value > maxPluginApiVersion) {
        errors.push(
            `${label} ${value} is newer than the plugin API SmileyChat currently ships (${maxPluginApiVersion}).`,
        );
    }
}

function validateArtifact(value: unknown, label: string, errors: string[]) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        errors.push(`${label} must be an object.`);
        return;
    }

    const artifact = value as Record<string, unknown>;
    validateAllowedKeys(artifact, allowedArtifactKeys, label, errors);

    const url = requireString(artifact.url, `${label}.url`, errors);
    if (!url) {
        return;
    }

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        errors.push(`${label}.url must be a valid URL.`);
        return;
    }

    if (parsed.protocol !== "https:") {
        errors.push(`${label}.url must use HTTPS.`);
    }
    if (!parsed.pathname.toLowerCase().endsWith(".zip")) {
        errors.push(`${label}.url path must end in .zip.`);
    }
}

function requireString(value: unknown, label: string, errors: string[]): string {
    if (typeof value !== "string" || !value.trim()) {
        errors.push(`${label} must be a non-empty string.`);
        return "";
    }

    return value.trim();
}

function optionalString(value: unknown, label: string, errors: string[]) {
    if (value !== undefined && (typeof value !== "string" || !value.trim())) {
        errors.push(`${label} must be a non-empty string when present.`);
    }
}

function validateAllowedKeys(
    value: Record<string, unknown>,
    allowedKeys: Set<string>,
    label: string,
    errors: string[],
) {
    for (const key of Object.keys(value)) {
        if (!allowedKeys.has(key)) {
            errors.push(`${label}.${key} is not supported.`);
        }
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHttpsUrl(value: string) {
    try {
        return new URL(value).protocol === "https:";
    } catch {
        return false;
    }
}
