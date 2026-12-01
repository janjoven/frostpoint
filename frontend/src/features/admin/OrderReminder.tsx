import { Bell } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { canAccess } from "../../lib/adminAccess";
import { filterAdminOrders } from "../../lib/adminOrderList";
import { fmtDateTime, orderRef } from "../../lib/format";
import { useAuth } from "../../store";
import { Order } from "./OrderParts";

const REFRESH_INTERVAL = 30_000;
export default function OrderReminder() {
  const user = useAuth((state) => state.user)!;
  const orders = useQuery({
    queryKey: ["orders", "latest"],
    queryFn: () => api<Order[]>("/orders"),
    refetchInterval: REFRESH_INTERVAL,
    enabled: canAccess(user, "orders"),
  });
  const pending = orders.data ? filterAdminOrders(orders.data, "Pending", "") : [];
  const pendingCount = pending.length;
  const oldestPending = pending[0];

  if (!canAccess(user, "orders") || pendingCount === 0) return null;

  return (
    <div className="admin-order-reminder-slot">
      <section className="dashboard-order-reminder" aria-labelledby="admin-order-reminder-title" data-ui-id="pending-orders-reminder">
        <span className="dashboard-reminder-icon" aria-hidden="true"><Bell size={18} weight="bold" /></span>
        <div className="dashboard-reminder-copy">
          <div className="dashboard-reminder-heading">
            <h2 id="admin-order-reminder-title">Order reminder</h2>
            <p className="dashboard-reminder-total" role="status"><span className="num">{pendingCount}</span> pending {pendingCount === 1 ? "order" : "orders"}</p>
          </div>
          {oldestPending && (
            <p className="dashboard-reminder-overview">
              Next pending order <span className="num">{orderRef(oldestPending)}</span>
              {" · "}{oldestPending.receiver_name}{" · "}{oldestPending.status}
              {oldestPending.schedule_at ? " · Scheduled " : " · Placed "}<time dateTime={oldestPending.schedule_at ?? oldestPending.created_at}>{fmtDateTime(oldestPending.schedule_at ?? oldestPending.created_at)}</time>
            </p>
          )}
        </div>
        <Link to="/admin/orders?filter=pending" className="btn sm">View orders</Link>
      </section>
    </div>
  );
}
