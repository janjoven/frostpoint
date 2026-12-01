import { Storefront, Truck } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { FormEvent, useId, useState } from "react";
import { Stepper } from "../../components/Stepper";
import { Button, ErrorState, Field, Modal, Skeleton } from "../../components/ui";
import { api } from "../../lib/api";
import { PAY_NAME, PH_MOBILE, availablePayments, cleanPhone, orderRef, pesoFixed, toLocalInput } from "../../lib/format";
import { useAct } from "../../lib/hooks";
import type { Product } from "../../store";
import { useOrderRiders } from "./OrderParts";

type Customer = { id: number; email: string; name: string; phone: string; address: string; is_active: boolean };
type Quote = { subtotal: string; delivery_fee: string; total: string; notes: string[] };

const DEFAULT_AREA = "MASBATE CITY";
const MAX_ORDER_QUANTITY = 10_000;
const maxQuantity = (product: Product) => Math.min(product.stock, MAX_ORDER_QUANTITY);

/** Staff enter an order taken by phone or at the counter. The modal expects a stable onClose callback. */
export function NewOrderModal({ onClose }: { onClose: () => void }) {
  const products = useQuery({ queryKey: ["products", "new-order"], queryFn: () => api<Product[]>("/products") });
  const customers = useQuery({ queryKey: ["users", "customers"], queryFn: () => api<Customer[]>("/admin/customers") });
  const locs = useQuery({ queryKey: ["locations"], queryFn: () => api<string[]>("/locations") });
  const cfg = useQuery({ queryKey: ["settings"], queryFn: () => api<Record<string, string>>("/settings") });
  const emailOptionsId = useId();

  const today = toLocalInput().slice(0, 10);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [mode, setMode] = useState<"delivery" | "pickup">("delivery");
  const [location, setLocation] = useState(DEFAULT_AREA);
  const [riderId, setRiderId] = useState<number | null>(null);
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [pay, setPay] = useState("COD");
  const [payRef, setPayRef] = useState("");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("");
  const [notes, setNotes] = useState("");
  const [errs, setErrs] = useState<Record<string, string>>({});

  const delivery = mode === "delivery";
  const riders = useOrderRiders(delivery);
  const timingLabel = delivery ? "Delivery" : "Pickup";
  const areas = [...new Set([DEFAULT_AREA, ...(locs.data ?? [])])];
  const activeCustomers = customers.data?.filter((customer) => customer.is_active) ?? [];
  const matchingCustomer = (value: string) => activeCustomers.find((customer) => customer.email.toLowerCase() === value.trim().toLowerCase());
  const catalog = products.data ?? [];
  const selectedProducts = catalog.filter((product) => quantities[product.id] > 0);
  const items = selectedProducts.map((product) => ({ product_id: product.id, qty: quantities[product.id] }));
  const unavailableProduct = selectedProducts.find((product) => quantities[product.id] > maxQuantity(product));
  const orderLocation = delivery ? location : "";
  const canQuote = items.length > 0 && !unavailableProduct && !products.isError;
  const quote = useQuery({
    queryKey: ["quote", "new-order", items, mode, orderLocation],
    queryFn: () => api<Quote>("/quote", { body: { items, mode, location: orderLocation } }),
    enabled: canQuote,
    retry: false,
  });
  const total = canQuote && !quote.isError ? quote.data : undefined;
  const initialFee = items.length === 0 ? (delivery ? cfg.data?.default_delivery_fee : 0) : undefined;
  const subtotal = total?.subtotal ?? (items.length === 0 ? 0 : undefined);
  const fee = total?.delivery_fee ?? initialFee;
  const grandTotal = total?.total ?? initialFee;

  const create = useAct((body: object) => api<{ id: number; created_at: string }>("/admin/orders", { body }), {
    invalidate: ["orders", "stats", "products", "users", "quote"], success: (order) => `Order ${orderRef(order)} created`,
  });

  const fillCustomer = (value: string) => {
    const customer = matchingCustomer(value);
    if (!customer) return;
    setName((current) => current.trim() ? current : customer.name);
    setPhone((current) => current.trim() ? current : customer.phone);
    setAddress((current) => current.trim() ? current : customer.address);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    const customer = matchingCustomer(email);
    const phoneNumber = cleanPhone(phone);
    const scheduledAt = date && time ? new Date(`${date}T${time}`) : null;

    if (name.trim().length < 2) errors.name = "Enter the customer's name.";
    if (!PH_MOBILE.test(phoneNumber)) errors.phone = "Enter a PH mobile number like 0917 123 4567.";
    if (email.trim() && !customer) {
      errors.email = customers.isError
        ? "Unable to verify the customer email. Try again or clear it for a walk-in order."
        : "Enter an active customer account email or leave this blank for a walk-in order.";
    }
    if (delivery && !address.trim()) errors.address = "Enter the delivery address.";
    if (time && !date) errors.date = "Choose a date.";
    else if (date && date < today) errors.date = "Choose today or a later date.";
    if (date > today && !time) errors.time = "Choose a time for the selected date.";
    else if (scheduledAt && !(scheduledAt.getTime() > Date.now())) errors.time = "Choose a time in the future.";

    setErrs(errors);
    if (Object.keys(errors).length || !total || quote.isFetching || create.isPending) return;
    create.mutate({
      customer_id: customer?.id ?? null,
      rider_id: delivery ? riderId : null,
      items, mode, location: orderLocation,
      receiver_name: name.trim(), phone: phoneNumber, address: delivery ? address.trim() : "",
      schedule_at: scheduledAt?.toISOString() ?? null,
      payment_method: pay, payment_ref: pay === "COD" ? "" : payRef.trim(), notes: notes.trim(),
    }, { onSuccess: onClose });
  };

  return (
    <Modal title="Make an Order" onClose={onClose} className="admin-new-order-modal">
      <form className="stack admin-new-order" onSubmit={submit} noValidate>
        <Field label="Customer Name *" error={errs.name}>{(props) => (
          <input {...props} className="input" name="name" placeholder="Full name" autoComplete="name" required
            value={name} maxLength={120} onChange={(event) => setName(event.target.value)} data-autofocus />
        )}</Field>

        <div className="admin-new-order-pair">
          <Field label="Mobile Number *" error={errs.phone}>{(props) => (
            <input {...props} className="input" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="09XXXXXXXXX" required
              value={phone} onChange={(event) => setPhone(event.target.value)} />
          )}</Field>
          <Field label="Customer Email (optional)" error={errs.email}>{(props) => (
            <input {...props} className="input" name="email" type="email" autoComplete="off" list={emailOptionsId}
              placeholder="For My Orders" value={email} onChange={(event) => setEmail(event.target.value)}
              onBlur={(event) => fillCustomer(event.target.value)} />
          )}</Field>
          <datalist id={emailOptionsId}>
            {activeCustomers.map((customer) => <option key={customer.id} value={customer.email} label={customer.name} />)}
          </datalist>
        </div>

        <div className="admin-new-order-mode" role="group" aria-label="Fulfilment method">
          <button className="btn" type="button" aria-pressed={delivery} onClick={() => setMode("delivery")}>
            <Truck size={18} aria-hidden="true" /> Delivery
          </button>
          <button className="btn" type="button" aria-pressed={!delivery} onClick={() => setMode("pickup")}>
            <Storefront size={18} aria-hidden="true" /> Pickup
          </button>
        </div>

        {delivery && (
          <>
            <Field label="Delivery Address *" error={errs.address}>{(props) => (
              <input {...props} className="input" name="address" autoComplete="street-address" placeholder="Street, Barangay, Masbate City" required
                value={address} onChange={(event) => setAddress(event.target.value)} />
            )}</Field>
            <div className="admin-new-order-pair">
              <Field label="Delivery Area">{(props) => (
                <select {...props} className="input" value={location} onChange={(event) => setLocation(event.target.value)}>
                  {areas.map((area) => <option key={area}>{area}</option>)}
                </select>
              )}</Field>
              <Field label="Rider (optional)" help={riders.isError ? "Could not load riders." : riders.data?.length === 0 ? "No active riders available." : undefined}>{(props) => (
                <select {...props} className="input" value={riderId ?? ""} onChange={(event) => setRiderId(event.target.value ? Number(event.target.value) : null)}>
                  <option value="">{riders.isPending ? "Loading riders…" : "Not assigned"}</option>
                  {riders.data?.map((rider) => <option key={rider.id} value={rider.id}>{rider.name}</option>)}
                </select>
              )}</Field>
            </div>
          </>
        )}

        <div className="admin-new-order-pair">
          <Field label={`${timingLabel} Date`} error={errs.date}>{(props) => (
            <input {...props} className="input" type="date" min={today} value={date} onChange={(event) => setDate(event.target.value)} />
          )}</Field>
          <Field label={`${timingLabel} Time`} error={errs.time}>{(props) => (
            <input {...props} className="input" type="time" value={time} onChange={(event) => setTime(event.target.value)} />
          )}</Field>
        </div>

        <Field label="Payment Method">{(props) => (
          <select {...props} className="input" value={pay} onChange={(event) => setPay(event.target.value)}>
            {availablePayments(cfg.data).map((method) => <option key={method} value={method}>{PAY_NAME[method] ?? method}</option>)}
          </select>
        )}</Field>
        {pay !== "COD" && (
          <Field label="Payment Reference (optional)">{(props) => (
            <input {...props} className="input num" value={payRef} maxLength={60} onChange={(event) => setPayRef(event.target.value)} />
          )}</Field>
        )}

        <fieldset className="admin-new-order-items">
          <legend>Products</legend>
          {products.isLoading ? <Skeleton h={44} /> : products.isError ? (
            <ErrorState error={products.error} retry={() => products.refetch()} />
          ) : catalog.length === 0 ? <p className="muted">No products available.</p> : (
            <ul>
              {catalog.map((product) => (
                <li key={product.id} className="admin-new-order-line">
                  <div className="wrap-any">
                    <strong>{product.name}</strong>
                    <small className="muted">{pesoFixed(product.price)} / {product.uom} · {product.stock} in stock</small>
                  </div>
                  <Stepper label={product.name} value={quantities[product.id] ?? 0}
                    min={product.min_order_qty} max={maxQuantity(product)}
                    onChange={(value) => setQuantities((current) => ({ ...current, [product.id]: value }))} />
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        <Field label="Notes (optional)">{(props) => (
          <input {...props} className="input" value={notes} maxLength={300} placeholder="Any notes for this order"
            onChange={(event) => setNotes(event.target.value)} />
        )}</Field>

        <div aria-live="polite">
          <dl className="admin-order-totals admin-new-order-totals">
            <div><dt>Subtotal</dt><dd className="num">{subtotal == null ? "—" : pesoFixed(subtotal)}</dd></div>
            <div><dt>{delivery && initialFee != null ? "Delivery Fee (est.)" : "Delivery Fee"}</dt><dd className="num">{fee == null ? "—" : pesoFixed(fee)}</dd></div>
            <div className="admin-order-grand"><dt>Total</dt><dd className="num">{grandTotal == null ? "—" : pesoFixed(grandTotal)}</dd></div>
          </dl>
          {unavailableProduct && <p className="err">Reduce the quantity for {unavailableProduct.name} to {maxQuantity(unavailableProduct)} or less.</p>}
          {canQuote && quote.isError && <ErrorState error={quote.error} retry={() => quote.refetch()} />}
          {canQuote && quote.isFetching && <p className="help">Calculating total…</p>}
          {total?.notes.map((note) => <p className="help" key={note}>{note}</p>)}
        </div>

        <Button className="primary admin-new-order-submit" type="submit" loading={create.isPending} disabled={!total || quote.isFetching}>Create Order</Button>
      </form>
    </Modal>
  );
}
