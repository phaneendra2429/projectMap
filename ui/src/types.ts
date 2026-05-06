/** Minimal shared typings for onboarding helpers. */

export type GNodeLike = {
  id: string;
  type: string;
  label: string;
  parent_file?: string;
};

export type MetadataPayloadLite = {
  primary_entry?: string | null;
  start_here_reason?: string | null;
  entry_points?: string[];
  python_execution?: {
    console_scripts: { script: string; target: string; resolved_file: string | null }[];
    main_guard_files: string[];
    summary_markdown: string;
  };
};
