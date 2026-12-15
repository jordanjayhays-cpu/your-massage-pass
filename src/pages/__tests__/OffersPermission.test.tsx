import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/siteVisit", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/flowLang", () => ({ useFlowLang: () => "en" }));
const save = vi.fn();
vi.mock("@/lib/marketingOptIn", async (orig) => {
  const real = await orig<typeof import("@/lib/marketingOptIn")>();
  return { ...real, savePermission: (...a: unknown[]) => save(...a) };
});

import OffersPermission from "@/pages/OffersPermission";
import { trackEvent } from "@/lib/siteVisit";
import { PERMISSION_COPY } from "@/lib/marketingOptIn";

// The one permission email's page (the Kelly rule's one exception, Jordan, 1 Dec 2026).
const TOKEN = "y" + "abcdefghijklmnop".repeat(10);
const at = (q: string) => window.history.replaceState({}, "", `/offers-permission${q}`);
const C = PERMISSION_COPY.en;
const yesBtn = () => screen.getByRole("button", { name: /Yes, send me offers/ });
const noBtn = () => screen.getByRole("button", { name: /No thanks/ });
const saveBtn = () => screen.getByRole("button", { name: C.save });

describe("/offers-permission", () => {
  beforeEach(() => { save.mockReset(); vi.mocked(trackEvent).mockClear(); });
  afterEach(() => at(""));

  it("saves nothing on load: the email's Yes only pre-highlights it", () => {
    at(`#p=${TOKEN}&c=yes&lang=en`);
    render(<OffersPermission />);
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText(C.notice, { exact: false })).toBeInTheDocument();
    expect(yesBtn()).toHaveAttribute("aria-pressed", "true");
    expect(noBtn()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(C.picked)).toBeInTheDocument();
  });

  it("the two answers are equals: same classes when neither is chosen", () => {
    at(`#p=${TOKEN}&lang=en`);
    render(<OffersPermission />);
    expect(yesBtn().className).toBe(noBtn().className);
    expect(yesBtn()).toHaveAttribute("aria-pressed", "false");
    expect(saveBtn()).toBeDisabled();
    expect(screen.getByText(C.pick)).toBeInTheDocument();
  });

  it("strips the token from the address bar at once", () => {
    at(`#p=${TOKEN}&c=no&lang=en`);
    render(<OffersPermission />);
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toContain(TOKEN);
    expect(window.location.search).toBe("?lang=en");
  });

  it("Save sends the chosen answer with the token; the person can switch first", async () => {
    save.mockResolvedValueOnce({ ok: true });
    at(`#p=${TOKEN}&c=yes&lang=en`);
    render(<OffersPermission />);
    fireEvent.click(noBtn());
    expect(noBtn()).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(C.savedNo));
    expect(save).toHaveBeenCalledWith({ choice: "no", lang: "en", p: TOKEN });
  });

  it("a yes says how to stop", async () => {
    save.mockResolvedValueOnce({ ok: true });
    at(`#p=${TOKEN}&c=yes&lang=en`);
    render(<OffersPermission />);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(C.savedYes));
  });

  it("a preview never says Saved", async () => {
    save.mockResolvedValueOnce({ ok: true, preview: true });
    at(`#p=${TOKEN}&c=yes&lang=en`);
    render(<OffersPermission />);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(C.preview));
    expect(screen.queryByText(C.savedYes)).toBeNull();
  });

  it("a failure keeps the buttons and says so, never Saved", async () => {
    save.mockResolvedValueOnce({ ok: false, error: "http_500" });
    at(`#p=${TOKEN}&c=yes&lang=en`);
    render(<OffersPermission />);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(C.failed));
    expect(yesBtn()).toBeInTheDocument();
  });

  it("an old yes link: told to write to support", async () => {
    save.mockResolvedValueOnce({ ok: false, error: "http_410:expired" });
    at(`#p=${TOKEN}&c=yes&lang=en`);
    render(<OffersPermission />);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(C.expired));
  });

  it("no link, or a broken one: no buttons, how to answer instead", () => {
    at("");
    render(<OffersPermission />);
    expect(screen.getByRole("alert")).toHaveTextContent(C.broken);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a link that arrived damaged is counted as a failed save (founder banner), nothing personal sent", () => {
    at(`#p=${TOKEN.slice(0, 40)}&c=yes&lang=en`);
    render(<OffersPermission />);
    expect(screen.getByRole("alert")).toHaveTextContent(C.broken);
    expect(vi.mocked(trackEvent)).toHaveBeenCalledWith("consent_save_error", { meta: { source: "permission_email", error: "bad_link" } });
  });

  it("the bare page (no link at all) is not counted: that is a visit, not a failed answer", () => {
    at("");
    render(<OffersPermission />);
    expect(vi.mocked(trackEvent)).not.toHaveBeenCalled();
  });

  it("a good link is not counted as an error", () => {
    at(`#p=${TOKEN}&c=no&lang=en`);
    render(<OffersPermission />);
    expect(vi.mocked(trackEvent)).not.toHaveBeenCalledWith("consent_save_error", expect.anything());
  });

  it("the postcard: its images are this site's own files, nothing loads from another host", () => {
    at(`#p=${TOKEN}&c=yes&lang=en`);
    const { container } = render(<OffersPermission />);
    const srcs = Array.from(container.querySelectorAll("[src]")).map((e) => e.getAttribute("src") || "");
    expect(srcs.length).toBeGreaterThanOrEqual(2);
    for (const s of srcs) expect(s.startsWith("/email/permission-postcard/"), s).toBe(true);
    expect(screen.getByRole("img", { name: "Massage Club" })).toHaveAttribute("src", "/email/permission-postcard/wordmark-terracotta.png");
    expect(screen.getByRole("img", { name: C.stampAlt })).toHaveAttribute("src", "/email/permission-postcard/stamp.png");
    for (const a of Array.from(container.querySelectorAll("a"))) expect(a.getAttribute("href")).toBe("/privacy");
    expect(container.querySelector("script, iframe, link")).toBeNull();
    expect(screen.getByText(C.card)).toBeInTheDocument();
  });

  it("the two answers keep the same classes when one is chosen (only aria-pressed differs)", () => {
    at(`#p=${TOKEN}&c=yes&lang=en`);
    render(<OffersPermission />);
    expect(yesBtn().className).toBe(noBtn().className);
    expect(yesBtn().getAttribute("style")).toBe(noBtn().getAttribute("style"));
  });

  it("a saved answer shows the postmark and the saved words, and only then", async () => {
    save.mockResolvedValueOnce({ ok: true });
    at(`#p=${TOKEN}&c=yes&lang=en`);
    const { container } = render(<OffersPermission />);
    expect(container.querySelector(".mcpc-done")).toBeNull();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(C.savedYes));
    expect(screen.getByRole("status")).toHaveTextContent(C.savedMark.trim());
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("Spanish: the Spanish stamp, the Spanish words, and Save sends lang es", async () => {
    save.mockResolvedValueOnce({ ok: true });
    const E = PERMISSION_COPY.es;
    at(`#p=${TOKEN}&c=yes&lang=es`);
    render(<OffersPermission />);
    expect(screen.getByRole("img", { name: E.stampAlt })).toHaveAttribute("src", "/email/permission-postcard/stamp-es.png");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(E.title);
    expect(screen.getByText(E.card)).toBeInTheDocument();
    expect(screen.getByText(E.picked)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: E.save }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(E.savedYes));
    expect(save).toHaveBeenCalledWith({ choice: "yes", lang: "es", p: TOKEN });
  });

  it("Spanish with lang=es", () => {
    at(`#p=${TOKEN}&c=no&lang=es`);
    render(<OffersPermission />);
    expect(screen.getByRole("button", { name: /No, gracias/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(PERMISSION_COPY.es.notice, { exact: false })).toBeInTheDocument();
  });
});
