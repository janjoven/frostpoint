from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
import json

from sqlalchemy import select

from app import models, seed
from app.db import SessionLocal
from tests.conftest import login


def pid(name):
    with SessionLocal() as db:
        return db.scalar(select(models.Product).where(models.Product.name == name)).id


def order_body(items, **kw):
    return {"items": items, "mode": "delivery", "location": "MASBATE CITY", "receiver_name": "Test Cust",
            "phone": "09171234567", **kw}


def test_product_photo_lifecycle(client, admin, customer, monkeypatch, tmp_path):
    from app.config import settings

    monkeypatch.setattr(settings, "proofs_dir", str(tmp_path))
    data = {"name": "Photographed ice", "category": "Ice Tube", "price": "10"}
    png = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==")

    def upload(method, path, headers, content=png):
        return client.request(method, path, headers=headers, data={"fields": json.dumps(data)},
                              files={"image": ("ice.png", content, "image/png")})

    assert upload("POST", "/api/products/with-image", customer).status_code == 403
    assert upload("POST", "/api/products/with-image", admin, b"RIFF0000WAVE").status_code == 415
    assert not any(p["name"] == data["name"] for p in client.get("/api/products").json())
    created = upload("POST", "/api/products/with-image", admin)
    assert created.status_code == 201, created.text
    product = created.json()
    original_url = product["image_url"]
    image = client.get(original_url)
    assert image.content == png and image.headers["content-type"] == "image/png"
    product_path = f"/api/products/{product['id']}"
    assert client.put(product_path, headers=admin, json=data).json()["image_url"] == original_url
    assert upload("PUT", product_path + "/with-image", admin, b"%PDF-1.7").status_code == 415
    assert client.get(original_url).status_code == 200

    replaced = upload("PUT", product_path + "/with-image", admin)
    assert replaced.status_code == 200, replaced.text
    replacement = replaced.json()["image_url"]
    assert replacement != original_url and client.get(original_url).status_code == 404
    assert client.get(replacement).content == png
    assert client.put(product_path, headers=admin, json={**data, "image_url": ""}).json()["image_url"] == ""
    assert client.get(replacement).status_code == 404

    final_image = upload("PUT", product_path + "/with-image", admin).json()["image_url"]
    assert client.delete(product_path, headers=admin).status_code == 204
    assert client.get(final_image).status_code == 404


def test_phone_normalised(client, customer):
    assert client.get("/api/auth/me", headers=customer).json()["phone"] == "09171234567"


def test_quote_matrix(client):
    tube, block = pid("Ice Tube"), pid("Ice Block")
    q = lambda items, **kw: client.post("/api/quote", json={"items": items, "mode": "delivery",
                                                             "location": "MASBATE CITY", **kw}).json()
    assert q([{"product_id": tube, "qty": 10}])["delivery_fee"] == "12.00"
    assert q([{"product_id": block, "qty": 3}])["delivery_fee"] == "150.00"  # 50 x 3 pieces
    assert q([{"product_id": tube, "qty": 10}], mode="pickup")["delivery_fee"] == "0.00"
    assert q([{"product_id": tube, "qty": 10}], location="NOWHERE")["delivery_fee"] == "50.00"  # default fee


def test_client_cannot_set_prices(client, customer):
    tube = pid("Ice Tube")
    body = order_body([{"product_id": tube, "qty": 10}], total=1, delivery_fee=0)
    o = client.post("/api/orders", json=body, headers=customer).json()
    assert o["total"] == "112.00"


def test_customer_blocked_from_admin(client, customer, admin):
    assert client.get("/api/admin/stats", headers=customer).status_code == 403
    assert client.get("/api/orders", headers=customer).status_code == 403
    tube = pid("Ice Tube")
    oid = client.post("/api/orders", json=order_body([{"product_id": tube, "qty": 10}]), headers=customer).json()["id"]
    other = client.post("/api/auth/register", json={"name": "Other", "email": "o@example.com",
                                                     "password": "Password123", "phone": "09170000000"}).json()
    h2 = {"Authorization": "Bearer " + other["access_token"]}
    assert client.get(f"/api/orders/{oid}", headers=h2).status_code == 404
    assert client.get(f"/api/orders/{oid}", headers=admin).status_code == 200


def test_cannot_self_promote(client, customer):
    r = client.patch("/api/auth/me", json={"role": "admin"}, headers=customer)
    assert client.get("/api/auth/me", headers=customer).json()["role"] == "customer"
    assert r.status_code == 200


def test_status_transitions_and_cancel_restores_stock(client, customer, admin):
    tube = pid("Ice Tube")
    oid = client.post("/api/orders", json=order_body([{"product_id": tube, "qty": 100}]), headers=customer).json()["id"]
    stock = lambda: next(p["stock"] for p in client.get("/api/products").json() if p["id"] == tube)
    assert stock() == 700
    bad = client.patch(f"/api/orders/{oid}/status", json={"status": "Out for Delivery"}, headers=admin)
    assert bad.status_code == 400  # must be confirmed first
    assert client.patch(f"/api/orders/{oid}/status", json={"status": "Cancelled"}, headers=admin).status_code == 400
    ok = client.patch(f"/api/orders/{oid}/status", json={"status": "Cancelled", "reason": "no"}, headers=admin)
    assert ok.status_code == 200 and stock() == 800
    assert client.patch(f"/api/orders/{oid}/status", json={"status": "Out for Delivery"},
                        headers=admin).status_code == 400


def test_order_events_record_each_step(client, customer, admin):
    tube = pid("Ice Tube")
    o = client.post("/api/orders", json=order_body([{"product_id": tube, "qty": 10}]), headers=customer).json()
    assert o["status"] == "Order Placed"
    assert [e["status"] for e in o["events"]] == ["Order Placed"]
    for st in ("Order Confirmed", "Preparing", "Out for Delivery", "Delivered Successfully"):
        assert client.patch(f"/api/orders/{o['id']}/status", json={"status": st}, headers=admin).status_code == 200
    mine = client.get("/api/orders/mine", headers=customer).json()[0]
    assert [e["status"] for e in mine["events"]] == [
        "Order Placed", "Order Confirmed", "Preparing", "Out for Delivery", "Delivered Successfully"]


def test_payment_status_flow(client, customer, admin):
    tube = pid("Ice Tube")
    cod = client.post("/api/orders", json=order_body([{"product_id": tube, "qty": 10}]), headers=customer).json()
    assert cod["payment_status"] == "cod_due"
    for st in ("Order Confirmed", "Out for Delivery", "Delivered Successfully"):
        client.patch(f"/api/orders/{cod['id']}/status", json={"status": st}, headers=admin)
    assert client.get(f"/api/orders/{cod['id']}", headers=customer).json()["payment_status"] == "paid"

    gc = client.post("/api/orders", json=order_body([{"product_id": tube, "qty": 10}], payment_method="GCash"),
                     headers=customer).json()
    assert gc["payment_status"] == "unpaid"
    png = {"file": ("x.png", b"\x89PNG\r\n" + b"0" * 20)}
    assert client.post(f"/api/orders/{gc['id']}/proof", files=png, headers=customer).status_code == 204
    assert client.get(f"/api/orders/{gc['id']}", headers=customer).json()["payment_status"] == "proof_sent"
    assert client.patch(f"/api/orders/{gc['id']}/payment", json={"payment_status": "paid"}, headers=customer).status_code == 403
    ok = client.patch(f"/api/orders/{gc['id']}/payment", json={"payment_status": "paid"}, headers=admin)
    assert ok.status_code == 200 and ok.json()["payment_status"] == "paid"
    assert client.patch(f"/api/orders/{gc['id']}/payment", json={"payment_status": "proof_sent"},
                        headers=admin).status_code == 400


def test_saved_addresses(client, customer):
    add = lambda **kw: client.post("/api/addresses", headers=customer, json={
        "label": "Home", "location": "masbate city", "address": "Zone 3", **kw})
    first = add()
    assert first.status_code == 201 and first.json()["location"] == "MASBATE CITY"
    assert first.json()["is_default"] is True  # first address becomes the default
    second = add(label="Shop", is_default=True).json()
    listed = client.get("/api/addresses", headers=customer).json()
    assert [a["label"] for a in listed] == ["Shop", "Home"] and listed[0]["is_default"]
    assert add(location="NOWHERE").status_code == 400
    # deleting the default promotes the next one
    assert client.delete(f"/api/addresses/{second['id']}", headers=customer).status_code == 204
    assert client.get("/api/addresses", headers=customer).json()[0]["is_default"] is True
    for i in range(4):
        add(label=f"A{i}")
    assert add(label="one too many").status_code == 400


def test_addresses_are_private(client, customer):
    a = client.post("/api/addresses", headers=customer, json={
        "label": "Home", "location": "MOBO", "address": "Zone 1"}).json()
    other = client.post("/api/auth/register", json={"name": "Other", "email": "o@example.com",
                                                     "password": "Password123", "phone": "09170000000"}).json()
    h2 = {"Authorization": "Bearer " + other["access_token"]}
    assert client.get("/api/addresses", headers=h2).json() == []
    assert client.delete(f"/api/addresses/{a['id']}", headers=h2).status_code == 404
    assert client.patch(f"/api/addresses/{a['id']}/default", headers=h2).status_code == 404
    assert client.get("/api/addresses").status_code == 401


def make_rider(client, admin, email="r@example.com"):
    r = client.post("/api/admin/team", headers=admin, json={
        "name": "Rider One", "email": email, "password": "Password123", "role": "rider"})
    assert r.status_code == 201, r.text
    tok = client.post("/api/auth/login", json={"email": email, "password": "Password123"}).json()["access_token"]
    return r.json()["id"], {"Authorization": "Bearer " + tok}


def test_staff_page_access_is_saved_and_enforced(client, admin):
    created = client.post("/api/admin/team", headers=admin, json={
        "name": "Orders Staff", "email": "orders-staff@example.com", "password": "Password123",
        "phone": "+63 917 123 4567", "role": "staff", "page_access": ["orders"]})
    assert created.status_code == 201, created.text
    assert created.json()["phone"] == "09171234567"
    staff = login(client, "orders-staff@example.com", "Password123")
    assert client.get("/api/auth/me", headers=staff).json()["page_access"] == ["orders"]
    assert client.get("/api/orders", headers=staff).status_code == 200
    assert client.get("/api/admin/stats", headers=staff).status_code == 403
    assert client.get("/api/admin/reports/weekly", headers=staff).status_code == 403
    assert client.get("/api/admin/team", headers=staff).status_code == 403
    assert client.post("/api/products", headers=staff, json={}).status_code == 403
    updated = client.patch(f"/api/admin/users/{created.json()['id']}", headers=admin,
                           json={"page_access": ["orders", "reports"]})
    assert updated.status_code == 200, updated.text
    assert client.get("/api/admin/reports/weekly", headers=staff).status_code == 200


def test_staff_with_users_access_cannot_grant_higher_privileges(client, admin):
    created = client.post("/api/admin/team", headers=admin, json={
        "name": "User Staff", "email": "user-staff@example.com", "password": "Password123",
        "role": "staff", "page_access": ["users"]})
    assert created.status_code == 201, created.text
    staff = login(client, "user-staff@example.com", "Password123")
    assert client.get("/api/admin/team", headers=staff).status_code == 200
    assert client.post("/api/admin/team", headers=staff, json={
        "name": "Owner Two", "email": "owner-two@example.com", "password": "Password123",
        "role": "owner"}).status_code == 403
    assert client.post("/api/admin/team", headers=staff, json={
        "name": "More Staff", "email": "more-staff@example.com", "password": "Password123",
        "role": "staff", "page_access": ["orders"]}).status_code == 403
    assert client.patch(f"/api/admin/users/{created.json()['id']}", headers=staff,
                        json={"role": "owner"}).status_code == 403


def place(client, customer, payment_method="COD", **kw):
    body = order_body([{"product_id": pid("Ice Tube"), "qty": 10}], payment_method=payment_method, **kw)
    return client.post("/api/orders", json=body, headers=customer).json()


def advance(client, admin, oid, *statuses):
    for st in statuses:
        assert client.patch(f"/api/orders/{oid}/status", json={"status": st}, headers=admin).status_code == 200


def test_rider_assignment_rules(client, customer, admin):
    rid, _ = make_rider(client, admin)
    o = place(client, customer)
    assign = lambda oid, rider_id: client.patch(f"/api/orders/{oid}/rider", json={"rider_id": rider_id}, headers=admin)
    ok = assign(o["id"], rid)
    assert ok.status_code == 200 and ok.json()["rider_name"] == "Rider One"
    assert assign(o["id"], 1).status_code == 400  # account 1 is the admin, not a rider
    assert assign(o["id"], None).json()["rider_id"] is None
    pickup = place(client, customer, mode="pickup")
    assert assign(pickup["id"], rid).status_code == 400
    assert client.get("/api/riders", headers=admin).json()[0]["id"] == rid
    assert client.get("/api/riders", headers=customer).status_code == 403
    assert client.patch(f"/api/orders/{o['id']}/rider", json={"rider_id": rid}, headers=customer).status_code == 403


def test_rider_cannot_use_customer_or_staff_endpoints(client, customer, admin):
    rid, rh = make_rider(client, admin)
    o = place(client, customer)
    client.patch(f"/api/orders/{o['id']}/rider", json={"rider_id": rid}, headers=admin)
    assert client.get(f"/api/orders/{o['id']}", headers=rh).status_code == 404  # even when assigned
    assert client.get(f"/api/orders/{o['id']}/proof", headers=rh).status_code == 404
    assert client.get("/api/orders", headers=rh).status_code == 403
    assert client.get("/api/admin/stats", headers=rh).status_code == 403
    assert "bank_details" in client.get("/api/settings", headers=rh).json()
    assert "default_delivery_fee" not in client.get("/api/settings", headers=rh).json()
    assert client.get("/api/rider/orders", headers=customer).status_code == 403


def test_rider_delivery_flow_cod(client, customer, admin):
    rid, rh = make_rider(client, admin)
    o = place(client, customer)
    client.patch(f"/api/orders/{o['id']}/rider", json={"rider_id": rid}, headers=admin)
    assert client.get("/api/rider/orders", headers=rh).json() == []  # not confirmed yet
    assert client.post(f"/api/rider/orders/{o['id']}/start", headers=rh).status_code == 400
    advance(client, admin, o["id"], "Order Confirmed")
    listed = client.get("/api/rider/orders", headers=rh).json()
    assert [x["id"] for x in listed] == [o["id"]] and listed[0]["cash_to_collect"] == "112.00"
    assert "price" not in listed[0]["items"][0]
    assert client.post("/api/rider/location", json={"lat": 12.37, "lng": 123.62}, headers=rh).status_code == 409
    assert client.post(f"/api/rider/orders/{o['id']}/accept", headers=rh).json()["accepted_at"]
    assert client.post(f"/api/rider/orders/{o['id']}/start", headers=rh).json()["status"] == "Out for Delivery"
    for acc in (12.0, 8.0):
        assert client.post("/api/rider/location", json={"lat": 12.37, "lng": 123.62, "accuracy": acc}, headers=rh).status_code == 204
    assert client.post("/api/rider/location", json={"lat": 99, "lng": 0}, headers=rh).status_code == 422
    # cash must be confirmed before a COD delivery can be closed
    assert client.post(f"/api/rider/orders/{o['id']}/delivered", headers=rh).status_code == 400
    png = {"file": ("d.png", b"\x89PNG\r\n" + b"0" * 20)}
    ok = client.post(f"/api/rider/orders/{o['id']}/delivered", data={"cash_collected": "true"}, files=png, headers=rh)
    assert ok.status_code == 200 and ok.json()["status"] == "Delivered Successfully"
    mine = client.get(f"/api/orders/{o['id']}", headers=customer).json()
    assert mine["payment_status"] == "paid" and mine["has_delivery_proof"]
    assert [e["status"] for e in mine["events"]][-2:] == ["Out for Delivery", "Delivered Successfully"]
    assert client.get(f"/api/orders/{o['id']}/delivery-proof", headers=customer).status_code == 200
    # location is dropped once the rider has nothing in progress
    assert client.post("/api/rider/location", json={"lat": 12.37, "lng": 123.62}, headers=rh).status_code == 409
    with SessionLocal() as db:
        assert db.get(models.RiderLocation, rid) is None


def test_rider_isolation_and_photo_rules(client, customer, admin):
    rid, rh = make_rider(client, admin)
    _, other = make_rider(client, admin, "r2@example.com")
    o = place(client, customer, payment_method="GCash")
    client.patch(f"/api/orders/{o['id']}/rider", json={"rider_id": rid}, headers=admin)
    advance(client, admin, o["id"], "Order Confirmed")
    assert client.post(f"/api/rider/orders/{o['id']}/start", headers=other).status_code == 404
    assert client.post(f"/api/rider/orders/{o['id']}/start", headers=rh).status_code == 200
    pdf = {"file": ("d.pdf", b"%PDF-1.4 hello")}
    assert client.post(f"/api/rider/orders/{o['id']}/delivered", files=pdf, headers=rh).status_code == 415
    # e-wallet order: no cash to confirm, photo is optional
    done = client.post(f"/api/rider/orders/{o['id']}/delivered", headers=rh)
    assert done.status_code == 200 and done.json()["cash_to_collect"] == "0"
    assert client.get(f"/api/orders/{o['id']}/delivery-proof", headers=customer).status_code == 404


def test_location_released_when_order_cancelled_or_reassigned(client, customer, admin):
    rid, rh = make_rider(client, admin)
    rid2, _ = make_rider(client, admin, "r2@example.com")
    o = place(client, customer)
    client.patch(f"/api/orders/{o['id']}/rider", json={"rider_id": rid}, headers=admin)
    advance(client, admin, o["id"], "Order Confirmed")
    client.post(f"/api/rider/orders/{o['id']}/start", headers=rh)
    client.post("/api/rider/location", json={"lat": 12.37, "lng": 123.62}, headers=rh)
    with SessionLocal() as db:
        assert db.get(models.RiderLocation, rid) is not None
    client.patch(f"/api/orders/{o['id']}/rider", json={"rider_id": rid2}, headers=admin)  # reassigned away
    with SessionLocal() as db:
        assert db.get(models.RiderLocation, rid) is None


def test_no_oversell_under_concurrency(client, customer):
    block = pid("Ice Block")
    with SessionLocal() as db:
        db.get(models.Product, block).stock = 5
        db.commit()

    def buy(_):
        return client.post("/api/orders", json=order_body([{"product_id": block, "qty": 1}]), headers=customer).status_code

    with ThreadPoolExecutor(10) as ex:
        codes = list(ex.map(buy, range(10)))
    assert codes.count(201) == 5 and codes.count(409) == 5


def test_proof_rejects_bad_files(client, customer):
    tube = pid("Ice Tube")
    oid = client.post("/api/orders", json=order_body([{"product_id": tube, "qty": 10}]), headers=customer).json()["id"]
    bad = client.post(f"/api/orders/{oid}/proof", files={"file": ("x.png", b"not an image")}, headers=customer)
    assert bad.status_code == 415
    good = client.post(f"/api/orders/{oid}/proof", files={"file": ("x.png", b"\x89PNG\r\n" + b"0" * 20)}, headers=customer)
    assert good.status_code == 204


def test_team_password_change(client, customer, admin):
    rid, rh = make_rider(client, admin)
    put = lambda uid, headers, pw="NewPassword456": client.put(
        f"/api/admin/users/{uid}/password", json={"password": pw}, headers=headers)
    assert put(rid, customer).status_code == 403
    assert put(rid, rh).status_code == 403
    assert put(rid, admin, "short").status_code == 422
    customer_id = client.get("/api/auth/me", headers=customer).json()["id"]
    assert put(999999, admin).status_code == 404
    assert put(customer_id, admin).status_code == 204
    login(client, "t@example.com", "NewPassword456")

    assert put(rid, admin).status_code == 204
    old = client.post("/api/auth/login", json={"email": "r@example.com", "password": "Password123"})
    assert old.status_code == 401
    login(client, "r@example.com", "NewPassword456")
    assert "NewPassword456" not in client.get("/api/admin/activity", headers=admin).text

    client.post("/api/admin/team", headers=admin, json={
        "name": "Owner One", "email": "own@example.com", "password": "Password123", "role": "owner"})
    owner = login(client, "own@example.com", "Password123")
    admin_id = client.get("/api/auth/me", headers=admin).json()["id"]
    assert put(admin_id, owner).status_code == 403


def test_staff_make_order(client, customer, admin):
    cid = client.get("/api/auth/me", headers=customer).json()["id"]
    make = lambda headers, **kw: client.post(
        "/api/admin/orders", headers=headers, json=order_body([{"product_id": pid("Ice Tube"), "qty": 10}], **kw))
    assert make(customer).status_code == 403
    _, rider = make_rider(client, admin)
    assert make(rider).status_code == 403

    linked = make(admin, customer_id=cid)
    assert linked.status_code == 201, linked.text
    assert [o["id"] for o in client.get("/api/orders/mine", headers=customer).json()] == [linked.json()["id"]]

    walk_in = make(admin)
    assert walk_in.status_code == 201 and walk_in.json()["status"] == "Order Placed"
    assert len(client.get("/api/orders/mine", headers=customer).json()) == 1
    admin_id = client.get("/api/auth/me", headers=admin).json()["id"]
    assert make(admin, customer_id=admin_id).status_code == 400
    activity = client.get("/api/admin/activity", headers=admin).text
    assert "Made order FRP-" in activity and f"-{walk_in.json()['id']:06d}" in activity


def test_staff_make_order_assigns_rider_atomically(client, admin):
    rider_id, rider = make_rider(client, admin)
    product_id = pid("Ice Tube")
    body = order_body([{"product_id": product_id, "qty": 10}])

    def make(**overrides):
        return client.post("/api/admin/orders", headers=admin, json={**body, **overrides})

    stock = next(p["stock"] for p in client.get("/api/products").json() if p["id"] == product_id)
    admin_id = client.get("/api/auth/me", headers=admin).json()["id"]
    assert make(rider_id=admin_id).status_code == 400
    assert make(rider_id=rider_id, mode="pickup").status_code == 400
    assert client.get("/api/orders", headers=admin).json() == []
    assert next(p["stock"] for p in client.get("/api/products").json() if p["id"] == product_id) == stock

    created = make(rider_id=rider_id)
    assert created.status_code == 201, created.text
    order = created.json()
    assert (order["status"], order["rider_id"], order["rider_name"]) == ("Order Placed", rider_id, "Rider One")
    assert client.get("/api/rider/orders", headers=rider).json() == []
    advance(client, admin, order["id"], "Order Confirmed")
    assert [o["id"] for o in client.get("/api/rider/orders", headers=rider).json()] == [order["id"]]


def test_admin_edits_account(client, customer, admin):
    cid = client.get("/api/auth/me", headers=customer).json()["id"]
    edit = lambda uid, headers, **body: client.patch(f"/api/admin/users/{uid}", json=body, headers=headers)
    assert edit(cid, customer, name="Hacker").status_code == 403

    ok = edit(cid, admin, name="New Name", email="New@Example.com", phone="+63 917 000 1111")
    assert ok.status_code == 200, ok.text
    assert (ok.json()["name"], ok.json()["email"], ok.json()["phone"]) == ("New Name", "new@example.com", "09170001111")
    login(client, "new@example.com", "Password123")
    assert edit(cid, admin, phone="").json()["phone"] == ""
    assert edit(cid, admin, phone="12345").status_code == 422
    assert edit(cid, admin, email="not-an-email").status_code == 422
    assert edit(cid, admin, email="admin@frostpoint.ph").status_code == 409
    # Self-service profile updates cannot change the email.
    client.patch("/api/auth/me", json={"email": "mine@example.com"}, headers=customer)
    assert client.get("/api/auth/me", headers=customer).json()["email"] == "new@example.com"


def test_renaming_seed_admin_does_not_recreate_it(client, admin):
    admin_id = client.get("/api/auth/me", headers=admin).json()["id"]
    r = client.patch(f"/api/admin/users/{admin_id}", json={"email": "boss@example.com"}, headers=admin)
    assert r.status_code == 200, r.text
    seed.run()
    old = client.post("/api/auth/login", json={"email": "admin@frostpoint.ph", "password": "Frostpoint123!"})
    assert old.status_code == 401
