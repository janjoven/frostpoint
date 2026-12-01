import { MapPin, Phone, Trash } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { ProofImage } from "../../components/ProofImage";
import { Modal, StatusBadge } from "../../components/ui";
import { api } from "../../lib/api";
import { fmtDateTime, isOpen, NEXT, orderRef, PAY_LABEL, PAY_TONE, pesoFixed, toLocalInput } from "../../lib/format";
import { useAct } from "../../lib/hooks";
import { osmLink } from "../../lib/track";
import { ask, type Product } from "../../store";

export type Order = {
  id: number; customer_name: string; receiver_name: string; phone: string; address: string; location: string; mode: string;
  schedule_at: string | null; payment_method: string; payment_ref: string; payment_status: string; has_proof: boolean; notes: string;
  subtotal: string; delivery_fee: string; total: string; status: string; cancel_reason: string; created_at: string;
  items: { product_id: number | null; name: string; qty: number; price: string }[];
  events: { status: string; at: string }[];
  dest_lat: number | null; dest_lng: number | null; rider_id: number | null; rider_name: string; rider_accepted_at: string | null; has_delivery_proof: boolean;
};

export function useOrderProductUnits() {
  // Order lines only store the product ID. Include hidden products when looking up units.
  const products = useQuery({ queryKey: ["products", "all"], queryFn: () => api<Product[]>("/products?all=true") });
  return new Map((products.data ?? []).map((product) => [product.id, product.uom]));
}

export function OrderItems({ order, units }: { order: Order; units: ReadonlyMap<number, string> }) {
  return (
    <>
      <div className="table-wrap">
        <table className="admin-order-lines" aria-label="Order products">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Qty/UOM</th>
              <th aria-hidden="true" />
              <th scope="col">Unit Price</th>
              <th scope="col"><span className="sr-only">Amount</span></th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item, index) => (
              <tr key={index}>
                <th scope="row">{item.name}</th>
                <td className="num">{item.qty} {item.product_id == null ? "" : units.get(item.product_id)}</td>
                <td className="admin-order-times" aria-hidden="true">×</td>
                <td className="num">{pesoFixed(item.price)}</td>
                <td className="num admin-order-amount">{pesoFixed(Number(item.price) * item.qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="admin-order-totals">
        <div><dt>Subtotal</dt><dd className="num">{pesoFixed(order.subtotal)}</dd></div>
        <div><dt>Delivery Fee</dt><dd className="num">{pesoFixed(order.delivery_fee)}</dd></div>
        <div className="admin-order-grand"><dt>Total</dt><dd className="num">{pesoFixed(order.total)}</dd></div>
      </dl>
    </>
  );
}

export function useOrderActions() {
  const setStatus = useAct(async ({ order, status }: { order: Order; status: string }) => {
    let reason = "";
    if (status === "Cancelled") {
      const r = await ask({ title: `Cancel order ${orderRef(order)}?`, confirm: "Cancel order", danger: true, input: { label: "Reason (required)", required: true } });
      if (!r) throw new Error("Cancellation aborted");
      reason = String(r);
    }
    return api(`/orders/${order.id}/status`, { method: "PATCH", body: { status, reason } });
  }, { invalidate: ["orders", "stats", "products"], success: "Order updated" });

  const remove = useAct(async (order: Order) => {
    const ok = await ask({ title: `Delete order ${orderRef(order)}?`, body: "This permanently removes the order and its history.", confirm: "Delete", danger: true });
    if (!ok) throw new Error("Delete cancelled");
    return api(`/orders/${order.id}`, { method: "DELETE" });
  }, { invalidate: ["orders", "stats"], success: "Order deleted" });
  return { setStatus, remove };
}

export function StatusSelect({ o }: { o: Order }) {
  const { setStatus } = useOrderActions();
  const next = NEXT[o.status] ?? [];
  if (!next.length) return <StatusBadge status={o.status} />;
  return (
    <label>
      <span className="sr-only">Change status of order {orderRef(o)}</span>
      <select className="input" style={{ minWidth: 170 }} value={o.status} disabled={setStatus.isPending}
        onChange={(e) => setStatus.mutate({ order: o, status: e.target.value })}>
        <option value={o.status}>{o.status}</option>
        {next.map((n) => <option key={n}>{n}</option>)}
      </select>
    </label>
  );
}

export const ProofViewer = ProofImage;

export function useOrderRiders(enabled = true) {
  return useQuery({ queryKey: ["riders"], queryFn: () => api<{ id: number; name: string }[]>("/riders"), enabled });
}

/** Staff pick which rider delivers an order; riders only see orders assigned to them. */
function RiderPicker({ o }: { o: Order }) {
  const riders = useOrderRiders();
  const assign = useAct((rider_id: number | null) => api(`/orders/${o.id}/rider`, { method: "PATCH", body: { rider_id } }),
    { invalidate: ["orders"], success: "Rider updated" });
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="field"><span className="lbl">Rider</span>
        <select className="input" value={o.rider_id ?? ""} disabled={assign.isPending}
          onChange={(e) => assign.mutate(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Not assigned</option>
          {riders.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      {o.rider_id && <small className="muted">{o.rider_accepted_at ? `Accepted ${fmtDateTime(o.rider_accepted_at)}` : "Not accepted yet"}</small>}
      {riders.data && !riders.data.length && <small className="muted">No riders yet. Add one under Users, Team &amp; Access.</small>}
    </div>
  );
}

export function OrderDetail({ o, onClose }: { o: Order; onClose: () => void }) {
  const units = useOrderProductUnits();
  const { remove } = useOrderActions();
  const resched = useAct((v: string) => api(`/orders/${o.id}/schedule`, { method: "PATCH", body: { schedule_at: new Date(v).toISOString() } }), { invalidate: ["orders"], success: "Schedule updated" });
  const pay = useAct((payment_status: "paid" | "unpaid") => api(`/orders/${o.id}/payment`, { method: "PATCH", body: { payment_status } }),
    { invalidate: ["orders", "stats"], success: "Payment updated" });
  return (
    <Modal title={`Order ${orderRef(o)}`} onClose={onClose} className="admin-order-detail">
      <header className="row spread admin-order-detail-summary">
        <strong className="wrap-any">{o.receiver_name}</strong>
        <div className="row">
          <StatusBadge status={o.status} />
          <time className="muted" dateTime={o.created_at}>{fmtDateTime(o.created_at)}</time>
        </div>
      </header>

      <OrderItems order={o} units={units} />

      <div className="admin-order-detail-grid">
        <section className="stack admin-order-detail-column" aria-label="Fulfilment">
          <h3>Fulfilment</h3>
          <div>
            <p className="muted wrap-any">{o.mode === "pickup" ? "Pickup" : `${o.address || "—"} (${o.location})`}</p>
            {o.phone && (
              <p><a className="admin-order-detail-contact-link" href={`tel:${o.phone}`}><Phone size={16} aria-hidden="true" /> {o.phone}</a></p>
            )}
            {o.dest_lat != null && o.dest_lng != null && <p><a className="admin-order-detail-contact-link" href={osmLink({ lat: o.dest_lat, lng: o.dest_lng })} target="_blank" rel="noreferrer"><MapPin size={16} aria-hidden="true" /> Customer's pin on the map</a></p>}
            {o.notes && <p className="wrap-any">Note: {o.notes}</p>}
            {o.cancel_reason && <p className="err wrap-any">Cancelled: {o.cancel_reason}</p>}
          </div>
          {o.mode === "delivery" && isOpen(o.status) && <RiderPicker o={o} />}
          {o.mode === "delivery" && !isOpen(o.status) && o.rider_name && <p className="muted">Rider: {o.rider_name}</p>}
          {o.has_delivery_proof && <div className="stack admin-order-detail-column"><strong>Delivery photo</strong><ProofViewer id={o.id} kind="delivery-proof" /></div>}
          <label className="field admin-order-detail-bottom"><span className="lbl">Scheduled for</span>
            <input type="datetime-local" className="input" defaultValue={toLocalInput(o.schedule_at ?? o.created_at)}
              onBlur={(e) => e.target.value && e.target.value !== toLocalInput(o.schedule_at ?? o.created_at) && resched.mutate(e.target.value)} />
          </label>
        </section>

        <div className="stack admin-order-detail-column">
          <section aria-label="Order history">
            <h3>History</h3>
            <ul className="muted admin-order-detail-history">
              {o.events.map((event, index) => <li key={index}>{event.status} · {fmtDateTime(event.at)}</li>)}
            </ul>
          </section>
          <section className="stack admin-order-detail-column admin-order-detail-bottom" aria-label="Payment">
            <h3>Payment</h3>
            <div className="row spread">
              <span className="muted wrap-any">{o.payment_method}{o.payment_ref && ` · ref ${o.payment_ref}`}</span>
              <span className={`badge ${PAY_TONE[o.payment_status] ?? ""}`}>{PAY_LABEL[o.payment_status] ?? o.payment_status}</span>
            </div>
            {o.has_proof && <ProofViewer id={o.id} />}
            {o.status !== "Cancelled" && (o.payment_status === "paid"
              ? <button type="button" className="btn sm" disabled={pay.isPending} onClick={() => pay.mutate("unpaid")}>Undo mark as paid</button>
              : <button type="button" className="btn primary sm" disabled={pay.isPending} onClick={() => pay.mutate("paid")}>Mark as paid</button>)}
          </section>
        </div>
      </div>

      <footer className="row spread admin-order-detail-actions">
        <button type="button" className="btn danger" disabled={remove.isPending} onClick={() => remove.mutate(o, { onSuccess: onClose })}><Trash size={18} aria-hidden="true" /> Delete</button>
        <button type="button" className="btn primary" onClick={onClose}>Done</button>
      </footer>
    </Modal>
  );
}
