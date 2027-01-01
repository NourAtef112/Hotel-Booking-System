export type PaymentMethod = 'cash' | 'bank_transfer' | 'paymob'

export interface ChargeLine {
  id: number
  description: string
  amount: number
  created_at: string
  created_by: string | null
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
}

export interface PaymentLine {
  id: number
  kind: 'payment' | 'refund'
  method: PaymentMethod
  amount: number
  reference: string | null
  note: string | null
  refund_of: number | null
  /** What is left of a payment to give back. */
  refundable: number
  created_at: string
  /** null: paid online by the guest. */
  created_by: string | null
}

/** GET /api/admin/bookings/{id}/folio */
export interface Folio {
  booking_id: number
  nights: number
  room_charge: number
  charges: ChargeLine[]
  payments: PaymentLine[]
  total_charges: number
  paid: number
  refunded: number
  /** Below zero: money to give back. */
  balance: number
  /** Set while a checked-in guest could still leave early. */
  balance_if_leaving_today: number | null
}

/** One change to a folio. `request_id` makes sending the same form twice count once. */
export type FolioChange =
  | { do: 'charge'; description: string; amount: string; request_id: string }
  | { do: 'void'; chargeId: number; reason: string }
  | { do: 'payment'; amount: string; method: PaymentMethod; reference?: string; note?: string; request_id: string }
  | { do: 'refund'; paymentId: number; amount: string; method: PaymentMethod; reference?: string; reason: string; request_id: string }
