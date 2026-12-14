# Advanced Custom Fields in Qino

## Moving definitions and content

1. In WordPress, use **ACF → Tools → Export** to download JSON. Use **Tools → Export** for the WXR file containing pages, posts and their metadata.
2. In Qino, open **Custom Fields (ACF) → Tools**. Import the JSON first. The importer accepts a single Local JSON object or an array. Matching keys replace definitions. Unrecognized settings stay in the JSON.
3. In **WordPress Import / Export**, import the WXR file. Select media downloads to copy attachments. Fields are linked through WordPress's hidden field-key references. Include the related posts in the same WXR file. Qino remaps their IDs after creating the pages, skips missing targets and lists the missing WordPress IDs in the import result.
4. To move back, export definitions from **Custom Fields (ACF) → Tools** and import them into ACF. Use **Export ACF content (WXR)** and the WordPress importer for the content. Exported posts are drafts. Map the source site's hostname to an author and enable attachment downloads if needed. The target must be able to reach the source media URLs.

WXR exports pages with ACF values, ordinary text blocks and supported ACF blocks. It is not a site backup. WordPress may skip existing posts and reassign IDs. Check media, taxonomy, user and page references on the destination. Global option values are separate from post metadata and are outside both exports.

### User references

In **WordPress Import / Export → Map ACF users**, add one row per WordPress user ID and enter the username of an existing active Qino account. The ID input suggests authors declared in the WXR header. You can also type IDs directly for people who did not author a post. Only superusers can map accounts. Unmapped references are cleared and reported after import, including inside grouped fields and blocks. This does not create accounts, change permissions or assign post ownership. For imports through the WXR API, pass `userMapping` with source IDs as keys and Qino usernames as values.

### Media

WXR exports public attachments referenced by image, file, gallery and media-library icon fields. For inherited access, the export checks whether a guest can read the file. Missing and private attachments are omitted. On import, enable **Download & import media attachments** to copy files using Qino’s remote file loader. Unresolved attachment IDs are listed in the result and cleared from the imported fields so they cannot point to unrelated files. With `wp.media` active, attachment titles, alternative text, captions and descriptions travel with the files.

The media picker uses the Qino media library for superusers with `wp.media` enabled. Other editors use the CMS file search. **Allowed File Types** filters the picker by filename extension. **Insert New Images** controls which end of a gallery receives new selections.

### Options Pages

Global values travel separately as [WP-CLI option list JSON](https://developer.wordpress.org/cli/commands/option/list/). For the default ACF storage, run this on the WordPress host in a private directory outside the web root, with WP-CLI configured for the source site.

```sh
wp option list --search='*options_*' --fields=option_name,option_value --format=json --unserialize > options.json
```

This search can include unrelated settings. Review the file before sharing. In Qino open **Options Pages**, select the page, then expand **Import / Export option values**. Import matches ACF key references within that page. It replaces matching top-level values including whole repeaters, preserves unrelated fields and validates all affected groups before saving. Export includes saved values only. Treat the file as sensitive. Check media and post IDs on the destination.

For custom string storage, use the same `post_id` prefix in the options page, the search and the public block. Two pages using the same group and prefix share values. Numeric post IDs, user and term storage are outside this option-list workflow.

To restore a reviewed Qino export on WordPress, first install the definitions. Back up the destination and use [wp option update](https://developer.wordpress.org/cli/commands/option/update/) for each row. This Python example requires WP-CLI configured for the destination. Adjust the prefix for custom storage. It writes individual options, so failures can leave a partial update.

```python
import json, subprocess

prefix = "options_"
with open("acf-options.json", encoding="utf-8") as file:
    rows = json.load(file)
values = {row["option_name"]: row["option_value"] for row in rows}
for name, value in values.items():
    if name.startswith("_" + prefix) and name[1:] in values and str(value).startswith("field_"):
        continue
    if name.startswith(prefix) and "_" + name in values:
        continue
    raise ValueError(name)
for name, value in values.items():
    subprocess.run(["wp", "option", "update", name, "--format=json"],
                   input=json.dumps(value), text=True, check=True)
```

## Editing

Search **Field Groups** by title, key, location or nested field name. Filter by status and select rows to export, activate or deactivate them together. **Select all** applies to visible results. Deactivation keeps page and option values.

Open a group title to change the definition. **Advanced · ACF JSON** lets you edit the same definition directly. **Apply JSON** updates the visual editor. **Save Changes** validates and saves pending JSON edits too. Keep the definition key unchanged. **Location Rules** control which groups appear under **Custom Fields** in page edit mode. Use **Update** to save all matching groups together. Options pages also validate and save their groups together. Imported custom post types retain their type. For native Qino pages the visibility flag distinguishes pages from posts. The front page and roles use Qino equivalents. ACF-specific WordPress screens, PHP callbacks and third-party field controls are not available.

Add a **cms.cont.wp.acf** content block to show a group publicly. In the block’s **Custom Fields** panel choose **Field Group** and **Values from**, then click **Apply**. Choose **This page** for local values or an options page for shared values. Open the corresponding **Options Pages** entry to edit those values. Repeated block instances keep their own values. Paired ACF block comments become nested Qino content nodes. If a top-level block has no inline data and matching ACF field references exist in post metadata, Qino infers `usePostMeta` and stores those values on the page. Their ACF boundaries and attributes are restored on WXR export. Inner text is editable HTML. Other Gutenberg block comments are stripped. WordPress still needs the original block registration and theme template to render them there.

Drag a row number or layout heading to reorder items, or use the arrow buttons. The **+** control inserts a row above the current one. **Duplicate** copies it below. Set **Collapsed** to choose the field shown in a closed table row. Top-level repeaters support **Pagination** and **Rows per page** in the field editor. Changing pages limits the number of controls on screen. Saving submits all rows and public output includes the entire list.

For **Relationship**, **Post Object** and **Page Link**, Qino resolves visible page titles and links in the browser using the CMS API and current language. Without JavaScript the field label links to the page by ID.

For a top-level **Relationship** or **Post Object** field, use **Advanced → Bidirectional → Target Field** to maintain reverse links when saving a page. Choose **This Field** for symmetric links or select other post fields. Qino skips targets without edit access and checks selected pages again on subsequent saves. Reverse writes do not trigger further links. A full target field cancels the update to preserve existing selections. User and taxonomy profiles do not support reverse links yet.

**Taxonomy** fields use the existing `wp.taxonomy` module. For page-level fields, **Load Terms** reads the page’s assignments. **Save Terms** replaces the assignments of that taxonomy when the field is submitted. This requires the same superuser access as Qino’s term assignment API. **Create Terms** lets superusers add terms immediately. Options pages store field values independently of page assignments. WXR uses taxonomy and slug to match terms. Include WordPress term declarations in the source export so the old IDs can be resolved.

## Verification

The free ACF 6.8.13 plugin on WordPress 7.2 was used for a JSON and WXR round trip with text, checkboxes, a link, a date and a nested group. WP-CLI 3.0.1 and the free plugin were also used to round-trip global text, checkbox and group values through the Qino options page. The Qino tests cover cloned fields, repeaters, flexible layouts, gallery references, options and block instances. ACF Pro itself was not available for verification.
