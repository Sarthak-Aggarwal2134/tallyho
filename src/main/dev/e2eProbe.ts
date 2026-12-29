// The end-to-end run's stand-ins for the two native things Settings → Appearance asks for (Task 17): the file dialog
// that picks a theme file, and Finder. index.ts uses them only in an unpackaged TD_E2E run; devHooks sets and reads them.
export const e2eProbe: {
  /** The theme file the stubbed "Import theme…" dialog returns. */
  themeFile: string | null
  /** The folder "Open themes folder" asked to open (never opened for real). */
  openedFolder: string | null
} = { themeFile: null, openedFolder: null }
