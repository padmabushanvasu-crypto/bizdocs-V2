import React from "react";
import * as Sentry from "@sentry/react";

// Wraps an optional, display-only panel so that an error inside it can never
// take down the page it sits on. A daily page (GRN, DC, PO) must keep working
// even if a new panel fails; the failure is reported and a short note is shown
// in the panel's place.

interface Props {
  name: string;
  children: React.ReactNode;
  /**
   * Shown under the note when the panel fails. Used where the panel replaces
   * an existing view, so the existing view comes back instead of a blank area.
   */
  fallback?: React.ReactNode;
}
interface State {
  failed: boolean;
}

export class SafePanel extends React.Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`[SafePanel] ${this.props.name} failed to render`, error);
    try {
      Sentry.captureException(error, { tags: { panel: this.props.name } });
    } catch {
      // Reporting must never throw from here.
    }
  }

  render() {
    if (this.state.failed) {
      const note = (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="note">
          The {this.props.name} panel could not be shown. The rest of this page is not affected.
        </p>
      );
      if (this.props.fallback === undefined) return note;
      return (
        <>
          {note}
          {this.props.fallback}
        </>
      );
    }
    return this.props.children;
  }
}
