# Writing custom steps

[Configuration](configuration.md#processing-administration) · [Using workflows](user-guide.md#processing-workflows)

An export runs in this order.

1. **Output format** renders the edited pages. The built-in formats produce one PDF, one OCR text file, or one PNG, JPEG, or TIFF image per page.
2. **Processing** runs zero or more processors in order. Each processor receives the previous stage’s files and returns a new file list. To add a format such as WebP, render to a built-in format first, then convert it with a processor. The custom converter appears under **Add step**. The **Output format** menu lists the built-in renderers.
3. **Export destination** runs once, after processing. A destination delivers the final files, for example by copying them to storage or sending them to a document service.

## Install a step

- **From the filesystem.** Save a definition under `SCANSERVTS_DATA_DIR/processing/steps` as `<id>.yaml`, `<id>.yml`, or `<id>.json`. Include the JavaScript in the `source` field, as in the examples below. Use the same ID in the filename and inside the definition. The default Docker location is `/app/data/jobs/processing/steps` inside the container. The server reads this directory on demand. Reload the browser to see the updated catalog. Filesystem installation works without a processing admin token.
- **From the browser.** Set `SCANSERVTS_PROCESSING_ADMIN_TOKEN` on the server. Open **Processing → Steps**, enter the token, and select **New step** or **Edit source**. Select **YAML** or **JSON**, put the definition fields in **Step definition**, and put the JavaScript from `source` in **JavaScript source**. Leave out the `source: |` line and remove the two spaces of YAML indentation. **Save and publish** installs the step on that instance. To rename it later, change its display label and keep its ID so existing workflows can still find it.

Choose a unique ID of up to 64 characters using lowercase letters, digits, and hyphens, starting with a letter or digit. **Processing → Steps** shows accepted file types, a settings preview, and any invalid definition files.

Install only trusted JavaScript. Steps run on the server with the service account's filesystem and network access. The admin token controls editing, and anyone who can use the instance can run an installed step. Use HTTPS when entering the token over a network. Keep service credentials in the server environment and use step settings for workflow options.

## Custom output format example

Save this as `png-to-webp.yaml`. It uses ImageMagick's `magick` command with WebP support on the server. The quality setting is an integer from 0 to 100 and defaults to 85.

```yaml
id: png-to-webp
label: Convert PNG to WebP
shortLabel: WebP
kind: processor
accepts:
  - { type: image/png, min: 1 }
produces:
  - { type: image/webp, min: 1 }
settingsSchema:
  type: object
  properties:
    quality:
      type: integer
      title: WebP quality
      minimum: 0
      maximum: 100
      default: 85
  additionalProperties: false
source: |
  import { execFile } from "node:child_process";
  import { join } from "node:path";
  import { promisify } from "node:util";

  const magick = promisify(execFile);

  export default async function ({ files, settings, outputDirectory }) {
    const outputs = [];
    for (const [index, file] of files.entries()) {
      const name = `page-${String(index + 1).padStart(3, "0")}.webp`;
      await magick("magick", [
        file.path, "-quality", String(settings.quality), join(outputDirectory, name),
      ]);
      outputs.push({ name, type: "image/webp" });
    }
    return outputs;
  }
```

In **Scan → Export**, choose **PNG** under **Output format**, add **Convert PNG to WebP**, and select **Download** or **Saved files**. One page gives you a WebP file. Multiple pages give you a ZIP of WebP files in page order. Save the workflow to reuse its format, steps, settings, and destination.

## Custom export destination example

Save this as `archive-webp.yaml`. Create a directory and set `SCANSERVTS_WEBP_EXPORT_DIR` to its absolute path in the server environment. This variable is read by the example script. In Docker, mount the directory in the container, pass the environment variable to the service, and grant the service account write access. Each export creates a new batch subfolder.

```yaml
id: archive-webp
label: Archive WebP files
kind: destination
accepts:
  - { type: image/webp, min: 1 }
settingsSchema:
  type: object
  properties: {}
  additionalProperties: false
source: |
  import { copyFile, mkdtemp, rm } from "node:fs/promises";
  import { basename, isAbsolute, join } from "node:path";

  export default async function ({ files }) {
    const root = process.env.SCANSERVTS_WEBP_EXPORT_DIR;
    if (!root || !isAbsolute(root)) {
      throw new Error("Set SCANSERVTS_WEBP_EXPORT_DIR to an absolute path.");
    }

    const folder = await mkdtemp(join(root, "scan-"));
    try {
      for (const { name, path } of files) {
        await copyFile(path, join(folder, name));
      }
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
    return { message: `Archived ${files.length} file(s) in ${basename(folder)}.` };
  }
```

Use the same **PNG → Convert PNG to WebP** workflow and choose **Archive WebP files** under **Export destination**. Check the batch folder for the individual WebP files. For an integration that needs a single ZIP, add **Create ZIP** immediately before the destination and set the destination’s `accepts` rule to `{ type: application/zip, min: 1, max: 1 }`. Update its script to deliver the ZIP it receives.

## Definition and JavaScript contract

| Field | What to provide |
| --- | --- |
| `id`, `label`, `shortLabel` | Stable ID, display label, and an optional label of up to 40 characters for the Export workflow summary. |
| `kind` | `processor` for file transformations or `destination` for delivery. |
| `accepts`, `produces` | Lists of alternative file rules. Processors need at least one concrete output rule. Destinations omit `produces` or set it to `[]`. |
| `settingsSchema` | A JSON Schema draft-07 object schema. Its properties generate the workflow controls. Use `default` for preset values and `required` for mandatory settings. The server applies defaults and validates settings before running the step. |
| `source` | A Node.js ES module with a default export. Use a YAML literal block or a JSON string on disk, or the JavaScript field in the browser. |

Each file rule has a MIME `type`, a minimum count `min`, and an optional maximum count `max`. For exactly one file, set both counts to 1. Omitting `max` allows up to 500. One rule must match the entire batch. For example, separate PNG and JPEG rules accept an all-PNG or all-JPEG batch. Use `type: "*"` in `accepts` for any MIME type, including mixed batches. When chaining steps, make the next step accept every file set the previous step declares it can produce.

The server calls the default function with an object containing `files`, `settings`, and `outputDirectory`. The ordered `files` array contains `{ name, type, path }` entries. Read input bytes from `path`, which points to a temporary copy. External commands and dependencies must be available to the server process.

- **Processor.** Write regular files directly under `outputDirectory`, and return an ordered array of `{ name, type }` entries. Names must be unique plain filenames of up to 100 characters. Use a concrete MIME type without parameters. The server validates the manifest against `produces` and checks the contents of declared PDF, ZIP, PNG, JPEG, TIFF, and plain text files. A processor can return up to 500 files totaling at most 256 MiB.
- **Destination.** Complete the delivery before returning. Return an optional `{ message: "…" }` with up to 500 characters, or finish without a return value. The function also receives the optional `baseName` from Export. For a single input file with a supplied base name, the server applies that name and retains the file extension. With multiple files, the destination gets their original names and handles any naming or packaging itself.

Each script has a 30-second execution limit. The server cleans up its temporary files after the run. Throw an error when conversion or delivery fails. A failed export keeps the workbench pages available. Retrying runs the whole workflow again, including delivery, so design external integrations to handle repeat attempts.
