import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));

import * as Sentry from "@sentry/react";
import { SafePanel } from "@/components/SafePanel";

function Boom(): never {
  throw new Error("candidates.find is not a function");
}

describe("SafePanel", () => {
  afterEach(() => vi.restoreAllMocks());

  it("a panel that throws does not take the page down, and the failure is reported", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <div>
        <h1>GRN-1</h1>
        <SafePanel name="document flow">
          <Boom />
        </SafePanel>
        <button>Confirm</button>
      </div>
    );
    expect(screen.getByText("GRN-1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(screen.getByRole("note").textContent).toContain("document flow panel could not be shown");
    expect(Sentry.captureException).toHaveBeenCalled();
  });

  it("shows its content when nothing goes wrong", () => {
    render(<SafePanel name="x"><p>fine</p></SafePanel>);
    expect(screen.getByText("fine")).toBeInTheDocument();
    expect(screen.queryByRole("note")).toBeNull();
  });
});
