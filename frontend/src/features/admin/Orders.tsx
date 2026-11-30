import { ArrowClockwise, CaretLeft, CaretRight, MagnifyingGlass, MapPin, Phone, Plus, Receipt, Storefront, Truck } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Empty, ErrorState, Skeleton } from "../../components/ui";
import { api } from "../../lib/api";
import { ADMIN_ORDER_FILTERS, filterAdminOrders, type OrderFilter, type OrderSort } from "../../lib/adminOrderList";
import { fmtDateTime, PAY_LABEL, PAY_TONE } from "../../lib/format";
import { NewOrderModal } from "./NewOrder";
import { Order, OrderDetail, OrderItems, StatusSelect, useOrderProductUnits } from "./OrderParts";

const PAGE_SIZE = 10;
function Fulfilment({ order }: { order: Order }) {
  return <div className="admin-order-fulfilment"><span>{order.mode === "pickup" ? <Storefront size={15} aria-hidden="true" /> : <Truck size={15} aria-hidden="true" />}{order.mode === "pickup" ? "Pickup" : "Delivery"}</span>{order.mode === "delivery" && <small className="muted">{order.rider_name || "Rider not assigned"}</small>}</div>;
}
function Payment({ order }: { order: Order }) {
  return <div className="admin-order-payment"><span>{order.payment_method}</span>{order.status === "Cancelled" ? <small className="muted">Order cancelled</small> : <span className={`badge ${PAY_TONE[order.payment_status] ?? ""}`}>{PAY_LABEL[order.payment_status] ?? order.payment_status}</span>}</div>;
}

export default function Orders() {
  const q = useQuery({ queryKey: ["orders", "all"], queryFn: () => api<Order[]>("/orders") });
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = ADMIN_ORDER_FILTERS.find((value) => value.toLowerCase() === searchParams.get("filter")) ?? "All";
  const [term, setTerm] = useState("");
  const [sort, setSort] = useState<OrderSort>("newest");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Order | null>(null);
  const [making, setMaking] = useState(false);
  const closeMaking = useCallback(() => setMaking(false), []);
  const orders = q.data ?? [];
  const units = useOrderProductUnits();
  const rows = filterAdminOrders(orders, filter, term, sort);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages), start = (currentPage - 1) * PAGE_SIZE;
  const visible = rows.slice(start, start + PAGE_SIZE);
  const setFilter = (value: OrderFilter) => {
    const params = new URLSearchParams(searchParams);
    if (value === "All") params.delete("filter");
    else params.set("filter", value.toLowerCase());
    setSearchParams(params, { replace: true });
    setPage(1);
  };
  const clear = () => { setFilter("All"); setTerm(""); };
  const view = (order: Order) => <button type="button" className="btn sm admin-order-view" onClick={() => setOpen(order)} aria-label={`View order ${order.id}`}>View <CaretRight size={14} aria-hidden="true" /></button>;
  const number = (order: Order) => <button type="button" className="admin-order-number num" onClick={() => setOpen(order)} aria-label={`View order ${order.id}`}>#{order.id}</button>;

  return (
    <div className="admin-orders-page">
      <header className="admin-orders-heading">
        <div><h1>Orders</h1><p className="muted">Review purchases, manage deliveries, and update progress.</p></div>
        <div className="row">
        <button type="button" className="btn admin-orders-refresh" onClick={() => void q.refetch()} disabled={q.isFetching} aria-busy={q.isFetching}><ArrowClockwise size={17} aria-hidden="true" /> Refresh</button>
        <button type="button" className="btn primary" onClick={() => setMaking(true)}><Plus size={18} aria-hidden="true" /> Make an Order</button>
        </div>
      </header>
      <section className="card flush admin-orders-surface" aria-label="Manage orders">
        <div className="admin-orders-toolbar">
          <div className="admin-orders-filters" role="group" aria-label="Filter orders">
            {ADMIN_ORDER_FILTERS.map((value) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</button>)}
          </div>
          <label className="catalog-search admin-orders-search"><MagnifyingGlass size={19} aria-hidden="true" /><span className="sr-only">Search order number, customer name or phone</span><input className="input" placeholder="Search order #, customer or phone" value={term} onChange={(e) => { setTerm(e.target.value); setPage(1); }} type="search" /></label>
        </div>
        <div className="admin-orders-results">
          <span className="muted" role="status">{q.isLoading ? "Loading orders…" : q.isError ? "Unable to load orders" : rows.length ? <><strong>{rows.length}</strong> {filter === "All" ? "order" : filter.toLowerCase() + " order"}{rows.length === 1 ? "" : "s"}{term.trim() ? ` matching “${term.trim()}”` : ""}</> : "No matching orders"}</span>
          <label className="admin-orders-sort"><span className="sr-only">Sort orders</span><select className="input" value={sort} onChange={(e) => { setSort(e.target.value as OrderSort); setPage(1); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
        </div>
        {q.isLoading ? <div className="admin-orders-loading"><Skeleton h={200} /></div> : q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : !rows.length ? (
          <Empty icon={<Receipt size={32} aria-hidden="true" />} title={orders.length ? "No orders match your search" : "No orders yet"} hint={orders.length ? "Try an order number, customer name, or a different filter." : "New customer orders will appear here."} action={(term || filter !== "All") ? <button type="button" className="btn" onClick={clear}>Clear filters</button> : undefined} />
        ) : <>
          <div className="admin-orders-cards">{visible.map((order) => <article className="admin-order-card" key={order.id} aria-label={`Order ${order.id}`}>
            <header className="admin-order-card-head">
              <div>{number(order)}<span className="muted admin-order-customer">{order.receiver_name}</span></div>
              <small className="muted">{fmtDateTime(order.created_at)}</small>
            </header>
            <OrderItems order={order} units={units} />
            <footer className="admin-order-card-foot">
              <Fulfilment order={order} /><Payment order={order} />
              <div className="admin-order-contact">
                {order.phone && (
                  <a className="num" href={`tel:${order.phone}`}><Phone size={15} aria-hidden="true" /> {order.phone}</a>
                )}
                {order.mode === "delivery" && (
                  <p><MapPin size={15} aria-hidden="true" /> {[order.address, order.location].filter(Boolean).join(", ") || "—"}</p>
                )}
              </div>
              <div className="admin-order-card-actions"><StatusSelect o={order} />{view(order)}</div>
            </footer>
          </article>)}</div>
          <footer className="admin-orders-pagination"><span className="muted">Showing <strong>{start + 1}–{Math.min(start + PAGE_SIZE, rows.length)}</strong> of {rows.length}</span><div><button type="button" className="btn icon" aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><CaretLeft size={18} aria-hidden="true" /></button><span className="num">{currentPage} / {pages}</span><button type="button" className="btn icon" aria-label="Next page" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}><CaretRight size={18} aria-hidden="true" /></button></div></footer>
        </>}
      </section>
      {making && <NewOrderModal onClose={closeMaking} />}
      {open && <OrderDetail o={orders.find((order) => order.id === open.id) ?? open} onClose={() => setOpen(null)} />}
    </div>
  );
}
