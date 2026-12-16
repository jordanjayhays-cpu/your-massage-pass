// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EmailOffersPreferenceCard from "../EmailOffersPreferenceCard";

const mock = vi.hoisted(() => ({ from:vi.fn(), latest:vi.fn(), insert:vi.fn(), write:vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { from:mock.from } }));

describe("Email-only account preferences", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.from.mockReturnValue({
      select: () => ({order: () => ({order: () => ({limit: () => ({maybeSingle: mock.latest})})})}),
      insert: mock.insert,
    });
    mock.latest.mockResolvedValue({data:null,error:null});
    mock.insert.mockReturnValue({select: () => ({single:mock.write})});
  });
  afterEach(cleanup);

  it("does not save on load or preselect a choice; saves only the clicked Yes", async () => {
    mock.write.mockResolvedValue({data:{choice:"yes"},error:null});
    render(<EmailOffersPreferenceCard rawLang="en-GB" />);
    const yes=await screen.findByRole("button",{name:"Yes, email me offers"});
    const no=screen.getByRole("button",{name:"No thanks"});
    expect(yes.getAttribute("aria-pressed")).toBe("false");
    expect(no.getAttribute("aria-pressed")).toBe("false");
    expect(mock.insert).not.toHaveBeenCalled();
    fireEvent.click(yes);
    await waitFor(()=>expect(yes.getAttribute("aria-pressed")).toBe("true"));
    expect(mock.insert).toHaveBeenCalledWith({choice:"yes",language:"en"});
  });

  it("saves a Spanish No and leaves the prior Yes shown if a save fails", async () => {
    mock.latest.mockResolvedValue({data:{choice:"yes"},error:null});
    mock.write.mockResolvedValueOnce({data:null,error:{message:"offline"}})
      .mockResolvedValueOnce({data:{choice:"no"},error:null});
    render(<EmailOffersPreferenceCard rawLang="es-ES" />);
    const no=await screen.findByRole("button",{name:"No, gracias"});
    const yes=screen.getByRole("button",{name:"Sí, quiero recibir ofertas"});
    fireEvent.click(no);
    await screen.findByText("No hemos podido guardar tu respuesta. Inténtalo de nuevo.");
    expect(yes.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(no);
    await waitFor(()=>expect(no.getAttribute("aria-pressed")).toBe("true"));
    expect(mock.insert).toHaveBeenLastCalledWith({choice:"no",language:"es"});
  });

  it("does not accept a preference until the prior state loads successfully", async () => {
    mock.latest.mockResolvedValueOnce({data:null,error:{message:"not ready"}});
    render(<EmailOffersPreferenceCard rawLang="en" />);
    await screen.findByText("We couldn’t load your email preference.");
    expect(screen.queryByRole("button",{name:"Yes, email me offers"})).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Try again"}));
    await screen.findByRole("button",{name:"Yes, email me offers"});
    expect(mock.insert).not.toHaveBeenCalled();
  });
});
