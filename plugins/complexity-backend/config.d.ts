export interface Config {
  /** Cyclomatic complexity plugin (plugins/complexity-backend). */
  complexity?: {
    /**
     * How often to read the URLs in the `demoncartel.io/complexity-source`
     * annotation. Default every 6 hours.
     */
    schedule?: {
      frequency:
        | { hours?: number; minutes?: number; seconds?: number }
        | string;
      timeout: { hours?: number; minutes?: number; seconds?: number } | string;
      initialDelay?:
        | { hours?: number; minutes?: number; seconds?: number }
        | string;
    };
    /** Snapshots kept per component, newest first. Default 90. */
    retention?: number;
  };
}
