// One reader per signed-in session. The server also checks consent on each conversation request.
export function conversationConsent(fetchRequired: () => Promise<unknown>) {
  let readyUntil = 0;
  let pending: Promise<boolean> | undefined;
  return {
    accepted() { readyUntil = Date.now() + 60_000; },
    previouslyApproved: () => readyUntil > 0,
    check(): Promise<boolean> {
      if (Date.now() < readyUntil) return Promise.resolve(true);
      return pending ??= fetchRequired().then(required => {
        if (typeof required !== 'boolean') throw new Error('대화 이용 동의를 확인하지 못했어요.');
        readyUntil = required ? 0 : Date.now() + 60_000;
        return !required;
      }).finally(() => { pending = undefined; });
    },
  };
}
