// A moment is a test that holds only as something happens: an event test, or a `becomes` (a test turning true).
// What waits for one (a triggered rule's `on`, an activity's `when`, a state's `ends`) holds a test with a moment in it,
// alone, as one part of an `all`, or as an `any` of moments.

type O = Record<string, unknown>
const plain = (v: unknown): v is O => !!v && typeof v === 'object' && !Array.isArray(v)

/** Whether a test is itself a moment: an event test or a `becomes`. */
export const isMoment = (p: unknown): p is O => plain(p) && ('event' in p || 'becomes' in p)

/** Whether a test holds only at a moment. */
export const hasMoment = (p: unknown): boolean => isMoment(p)
  || (plain(p) && ((Array.isArray(p.all) && p.all.some(hasMoment)) || (Array.isArray(p.any) && p.any.length > 0 && p.any.every(hasMoment))))

/** A test split into its moment and the parts that must also hold then: `{all: [hit, raging]}` is the hit, with raging.
 *  An `any` of moments is one moment. A test with no moment has only parts. */
export function splitMoment(p: unknown): { moment?: O; rest: unknown[] } {
  if (isMoment(p) || (plain(p) && Array.isArray(p.any) && hasMoment(p))) return { moment: p as O, rest: [] }
  if (plain(p) && Array.isArray(p.all)) {
    const at = p.all.findIndex(hasMoment)
    if (at >= 0) {
      const inner = splitMoment(p.all[at])
      return { moment: inner.moment, rest: [...p.all.slice(0, at), ...inner.rest, ...p.all.slice(at + 1)] }
    }
  }
  return { rest: p === undefined ? [] : [p] }
}

/** The event tests a test waits for: its own, each of an `any` of moments, or the one in an `all`. */
export const eventTests = (p: unknown): O[] => {
  const { moment } = splitMoment(p)
  if (!moment) return []
  if ('event' in moment) return [moment]
  return Array.isArray(moment.any) ? moment.any.flatMap(eventTests) : []
}
