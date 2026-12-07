# SmileyChat Plugin Registry

This repository hosts the verified SmileyChat plugin registry.

SmileyChat loads the Store from this file:

```text
https://raw.githubusercontent.com/SmileyTatsu/smileychat-plugins/main/registry.json
```

The app default in `server/config/runtime-config.ts` points at that URL. Users can override it locally with `SMILEYCHAT_PLUGIN_REGISTRY_URL` for development or private registries.

## What Belongs Here

- `registry.json`: the live verified plugin list consumed by SmileyChat.
- `schemas/registry.schema.json`: JSON Schema for registry entries.
- `examples/`: copyable examples for new entries.
- `plugins/`: optional human-readable notes for verified plugins.

Plugin source code and release artifacts should live in each plugin's own repository. This registry stores metadata and reviewed artifact URLs only.

## Registry Entry Shape

Registry entries use prebuilt ZIP artifacts:

```json
{
    "id": "example-plugin",
    "name": "Example Plugin",
    "description": "Example SmileyChat plugin.",
    "version": "1.0.0",
    "author": "Example Author",
    "category": "tools",
    "status": "verified",
    "repository": "https://github.com/SmileyTatsu/example-plugin",
    "permissions": ["ui:settings", "storage"],
    "apiVersion": 1,
    "minAppVersion": "0.1.0",
    "artifact": {
        "url": "https://github.com/SmileyTatsu/example-plugin/releases/download/v1.0.0/example-plugin-1.0.0.zip"
    }
}
```

`artifact.url` must be an HTTPS URL whose path ends in `.zip`.

## Optional Entry Fields

- `permissions`: the permission list the artifact is reviewed for. SmileyChat
  compares it with the `permissions` array inside the packaged `plugin.json` and
  refuses to install an artifact that asks for anything else. List only
  permissions you actually use; the Store always shows the list before install,
  and a later entry that adds permissions triggers a fresh consent step.
- `apiVersion`: the plugin API contract the artifact was built against. Omit it
  for the original contract (`1`). A value higher than the app's contract is
  refused, because the plugin would call API members that do not exist yet.
- `minAppVersion`: the oldest SmileyChat release that can run the artifact, for
  example `0.1.0`. The Store disables Install and explains the requirement
  instead of downloading something the app cannot run.
- `provides`: capabilities the artifact registers for other plugins, such as
  `["embeddings@1"]`. List them so the Store can resolve another plugin's
  requirement to this entry. See [Capabilities](#capabilities).
- `requires`: capabilities the artifact needs, such as `["embeddings@1"]`. A
  requirement is hard unless it says `"optional": true`. The Store reads this
  before downloading anything, so it can install the provider first.

`apiVersion` and `minAppVersion` in the registry describe the artifact. The
packaged `plugin.json` should declare the same values; SmileyChat checks the
manifest inside the ZIP again and rejects a mismatch on its own terms.

## Capabilities

Plugins can offer named services to each other: one plugin provides a capability,
another requires it. SmileyChat starts providers before the plugins that need
them and refuses to enable a plugin whose hard requirements nothing installed
meets.

A registry entry declares both sides, in either form. The app normalizes both:

```json
{
    "provides": ["embeddings@1", { "id": "acme.sql", "version": 1 }],
    "requires": [
        "embeddings@1",
        { "capability": "acme.cache", "version": 2, "optional": true }
    ]
}
```

- Capability ids use lowercase letters, digits, `-` and `.`, and are at most 64
  characters. An id without a dot must be one SmileyChat defines itself
  (`embeddings` today). Everything else must be namespaced, such as
  `acme.sql`.
- Versions are whole numbers of 1 or higher and default to 1. `embeddings@2`
  is version 2 of `embeddings`. A requirement is met only by a provider of the
  same version.
- A requirement is hard unless its object form says `"optional": true`. A soft
  requirement only orders startup; the plugin runs with or without a provider.
- A list names each capability once, and a plugin cannot both provide and
  require the same capability.
- A malformed value fails `bun run validate` with a message naming the entry,
  the field, and the bad value. Nothing is silently dropped.

Declare capabilities in the registry entry and in the packaged `plugin.json`.
The registry entry is what the Store reads before it downloads anything:

- `requires` in the packaged `plugin.json` must not be harder than the registry
  entry. An artifact that adds a hard requirement, asks for a higher version, or
  turns an optional requirement into a hard one is refused at install, the same
  way SmileyChat refuses permissions the entry did not list.
- `provides` must describe what the artifact registers, because that is what
  resolves other plugins' requirements to this entry.
- When your plugin requires a capability another plugin provides, that plugin's
  entry lists it in `provides`. With both entries in the registry the Store
  offers to install and enable the provider together with your plugin; without
  it, the requirement is reported as unresolved.

## Status Values

- `official`: first-party plugins maintained by the SmileyChat project.
- `verified`: reviewed community plugins accepted for the public registry.

Do not self-assign `official`.

## Trust Model

SmileyChat plugins are trusted local browser code. Registry review reduces accidental installation from unknown sources, but it does not sandbox plugin code.

SmileyChat installs prebuilt ZIP artifacts. The user-facing install flow does not require SHA-256 hashes, Git, dependency installation, or plugin builds.
