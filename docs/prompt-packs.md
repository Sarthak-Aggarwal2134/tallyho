# Prompt packs

A prompt pack is a JSON file of extra lines for each ticket type, made to be shared. Import one in [Settings → Prompts](manual.md#prompts) with "Import prompt pack…". It is copied into the folder `prompt-packs` in the app's data folder.

```json
{
  "format": 1,
  "id": "team-habits",
  "name": "Team habits",
  "author": "Platform team",
  "additions": { "jira": "Put the ticket key at the start of every commit message." }
}
```

- `id`: lower-case letters, digits and dashes, as in a [theme file](theme-files.md#keys).
- `additions`: text for `manual`, `jira` and `slack` tickets, each optional and at most 2,000 characters.
- `author` is optional.

## What is checked

- A file is at most 16 KB, with these keys and text only.
- Importing does not turn a pack on. You choose it after its text was shown in full.
- Its lines come after the app's own, in a block that names the pack, each with `>` before it. So none of them can pass for your own lines, which Claude takes as your word. Lines that could pass for the app's own are left out, and the last line of the prompt says that the app's rules win.
- A pack is used only with the text you were shown. When its file changes afterwards, edited or imported again, sessions leave it out until you read it and choose it again.
