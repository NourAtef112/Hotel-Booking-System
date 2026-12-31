import { GUEST_FLAGS, GUEST_FLAG_BADGE, GUEST_FLAG_LABEL } from '../lib/constants'

/** VIP, Faculty and Do not rent badges; nothing for a guest without flags. */
export default function GuestFlags({ flags = [] }: { flags?: string[] }) {
  return (
    <>
      {GUEST_FLAGS.filter((f) => flags.includes(f)).map((f) => (
        <span key={f} className={`inline-block shrink-0 px-1.5 rounded-md text-[10px] leading-4 font-semibold border whitespace-nowrap ${GUEST_FLAG_BADGE[f]}`}>
          {GUEST_FLAG_LABEL[f]}
        </span>
      ))}
    </>
  )
}
