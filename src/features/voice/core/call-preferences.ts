import type { Batch, Event } from './types.ts';

type PendingTurn = { id: string; at: number; content: string };
const noCurrentPreference = JSON.stringify({context:{learned_preferences:{}}});

/** Only the current call owns these unconfirmed transcripts and its short-reply context. */
export class CallPreferences {
  private readonly pending = new Map<string, {turn: PendingTurn; classified: boolean}>();
  private shortFacts = '';

  record(message: Batch['messages'][number]) {
    if (message.role !== 'user') return;
    const {id, at, content} = message;
    if (this.pending.size >= 16) {
      // Keep confirmed preference changes while later ordinary transcripts await upload.
      const entries = Array.from(this.pending.values());
      const oldest = entries.find(entry => !entry.classified) ?? entries[0];
      this.pending.delete(oldest.turn.id);
    }
    this.pending.set(id, {turn:{id, at, content}, classified:false});
  }

  acknowledge(id: string) { this.pending.delete(id); }

  beginLookup(): PendingTurn[] {
    // A short turn may interrupt this lookup. Explicitly override the session's
    // startup snapshot until a fresh value is confirmed for this call.
    this.shortFacts = noCurrentPreference;
    const turns = Array.from(this.pending.values(), entry => entry.turn);
    // Leave room in the context request for the conversation itself and JSON encoding.
    let remaining = 24_000;
    return turns.reverse().filter(turn => {
      const size = turn.content.length;
      if (size > remaining) return false;
      remaining -= size;
      return true;
    }).reverse();
  }

  accept(context: Event, analyzedIds: unknown, submitted: PendingTurn[]) {
    if (Array.isArray(analyzedIds) && analyzedIds.every(id => typeof id === 'string')) {
      const relevant = new Set(analyzedIds);
      for (const {id} of submitted) {
        const entry = this.pending.get(id);
        if (!entry) continue; // May have been acknowledged during the lookup.
        if (relevant.has(id)) entry.classified = true;
        else this.pending.delete(id);
      }
    }
    const value = context.learned_preferences;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const {support, suggestions, speech, address, humor} = value as Event;
    if (speech !== undefined && speech !== 'polite' && speech !== 'casual') return;
    if (address !== undefined && address !== 'omit' && address !== 'profile_only' && address !== 'omit_profile') return;
    if (humor !== undefined && humor !== 'off' && humor !== 'no_teasing') return;
    if (support !== undefined && support !== 'listen_first' && support !== 'advice_welcome') return;
    if (suggestions !== undefined && suggestions !== 'welcome' && suggestions !== 'on_request') return;
    // An explicitly empty object clears a previous preference. Other lookup data must
    // never carry over into a short acknowledgment.
    this.shortFacts = JSON.stringify({context:{learned_preferences:{support, suggestions, speech, address, humor}}});
  }

  forShortReply() { return this.shortFacts; }
}
