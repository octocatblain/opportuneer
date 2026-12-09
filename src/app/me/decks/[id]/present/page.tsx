import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeckPresenter } from "@/components/deck-presenter";
import { requireOwner } from "@/lib/auth";
import { deckBrand, getDeck } from "@/lib/pitch/decks";
import { ME } from "@/lib/workspaces";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Present deck" };

/** My Workspace: present a deck (keyboard navigation, speaker notes, full screen). */
export default async function PresentDeck({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireOwner();
  const { id } = await params;
  const deck = await getDeck(user.id, id);
  if (!deck) notFound();
  const brand = await deckBrand(user.id, deck.company?.name ?? null);
  return <DeckPresenter title={deck.title} slides={deck.slides} brand={brand} back={`${ME}/decks/${deck.id}`} />;
}
