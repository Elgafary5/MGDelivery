const CUSTOMER_TOKEN_KEY = "mg_customer_token";
const CUSTOMER_USER_KEY = "mg_customer_user";
const ADMIN_TOKEN_KEY = "mg_admin_token";
const ADMIN_USER_KEY = "mg_admin_user";
const DRIVER_TOKEN_KEY = "mg_driver_token";
const DRIVER_USER_KEY = "mg_driver_user";

const statusMap = {
  waiting_price: "بانتظار التسعير",
  waiting_customer_approval: "بانتظار موافقة العميل",
  customer_approved: "العميل وافق على السعر",
  customer_rejected: "العميل رفض السعر",
  assigned: "تم تعيين سواق",
  picked: "تم الاستلام",
  onway: "في الطريق",
  delivered: "تم التسليم",
  cancelled: "ملغي"
};

const adminStatusOptions = Object.keys(statusMap);
const timers = {};
const listeners = {};

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function setYear() {
  const y = document.getElementById("year");
  if (y) y.textContent = new Date().getFullYear();
}

function formatDate(iso) {
  return new Date(iso).toLocaleString("ar-EG", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function money(value) {
  if (value === null || value === undefined || value === "") return "لم يتم التسعير";
  return `${Number(value).toLocaleString("ar-EG")} ج.م`;
}

function statusBadge(status) {
  const label = statusMap[status] || status;
  return `<span class="status ${escapeHtml(status)}">${escapeHtml(label)}</span>`;
}

function setSession(role, token, user) {
  if (role === "customer") {
    localStorage.setItem(CUSTOMER_TOKEN_KEY, token);
    localStorage.setItem(CUSTOMER_USER_KEY, JSON.stringify(user));
  } else if (role === "admin") {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
    localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(user));
  } else if (role === "driver") {
    localStorage.setItem(DRIVER_TOKEN_KEY, token);
    localStorage.setItem(DRIVER_USER_KEY, JSON.stringify(user));
  }
}

function getSession(role) {
  try {
    if (role === "customer") {
      const token = localStorage.getItem(CUSTOMER_TOKEN_KEY);
      const user = JSON.parse(localStorage.getItem(CUSTOMER_USER_KEY));
      if (token && user) return { token, user };
    }
    if (role === "admin") {
      const token = localStorage.getItem(ADMIN_TOKEN_KEY);
      const user = JSON.parse(localStorage.getItem(ADMIN_USER_KEY));
      if (token && user) return { token, user };
    }
    if (role === "driver") {
      const token = localStorage.getItem(DRIVER_TOKEN_KEY);
      const user = JSON.parse(localStorage.getItem(DRIVER_USER_KEY));
      if (token && user) return { token, user };
    }
    return null;
  } catch {
    return null;
  }
}

function clearSession(role) {
  if (role === "customer") {
    localStorage.removeItem(CUSTOMER_TOKEN_KEY);
    localStorage.removeItem(CUSTOMER_USER_KEY);
  }
  if (role === "admin") {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_USER_KEY);
  }
  if (role === "driver") {
    localStorage.removeItem(DRIVER_TOKEN_KEY);
    localStorage.removeItem(DRIVER_USER_KEY);
  }
}

function stopLiveUpdates(id) {
  if (timers[id]) {
    clearInterval(timers[id]);
    delete timers[id];
  }
  if (listeners[id]) {
    window.removeEventListener("storage", listeners[id]);
    delete listeners[id];
  }
}

function startLiveUpdates(id, fn, ms = 2300) {
  stopLiveUpdates(id);
  timers[id] = setInterval(fn, ms);
  listeners[id] = fn;
  window.addEventListener("storage", fn);
}

async function api(path, options = {}, role = null) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };

  if (role) {
    const session = getSession(role);
    if (session?.token) {
      headers.Authorization = `Bearer ${session.token}`;
    }
  }

  const target = `${API_BASE_URL}${path}`;
  const response = await fetch(target, {
    ...options,
    headers
  });

  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!response.ok) {
    const error = new Error(data.message || "Request failed");
    error.status = response.status;
    throw error;
  }

  return data;
}

function renderCustomerAuth(containerId, onSuccess) {
  const holder = document.getElementById(containerId);
  if (!holder) return;

  const session = getSession("customer");
  if (session?.token) {
    holder.classList.add("hidden");
    onSuccess(session);
    return;
  }

  holder.classList.remove("hidden");
  holder.innerHTML = `
    <div class="auth-box">
      <h2>حساب العميل</h2>
      <div class="auth-split">
        <section class="auth-card">
          <h3>تسجيل الدخول</h3>
          <p>لو عندك حساب بالفعل، ادخل بالإيميل وكلمة المرور.</p>
          <form id="${containerId}-login-form" class="grid-form">
            <label>الإيميل<input type="email" name="email" required></label>
            <label>كلمة المرور<input type="password" name="password" required></label>
            <button type="submit" class="btn ghost">دخول</button>
          </form>
        </section>

        <section class="auth-card">
          <h3>إنشاء حساب جديد</h3>
          <p>اكتب البيانات ثم استقبل كود التحقق على الإيميل.</p>
          <form id="${containerId}-register-form" class="grid-form">
            <label>الاسم الكامل<input type="text" name="name" required></label>
            <label>الإيميل<input type="email" name="email" required></label>
            <label>رقم الموبايل<input type="tel" name="phone" required></label>
            <label>كلمة المرور<input type="password" name="password" required></label>
            <button type="submit" class="btn primary">إرسال كود التحقق</button>
          </form>

          <div id="${containerId}-otp-box" class="hidden" style="margin-top:10px">
            <form id="${containerId}-otp-form" class="grid-form">
              <label>كود التحقق (OTP)<input type="text" name="code" maxlength="6" required></label>
              <button type="submit" class="btn primary">تأكيد الكود وإنشاء الحساب</button>
              <button type="button" id="${containerId}-resend" class="btn ghost">إعادة إرسال الكود</button>
            </form>
          </div>
        </section>
      </div>
      <p id="${containerId}-feedback" class="feedback"></p>
    </div>
  `;

  const loginForm = document.getElementById(`${containerId}-login-form`);
  const registerForm = document.getElementById(`${containerId}-register-form`);
  const otpBox = document.getElementById(`${containerId}-otp-box`);
  const otpForm = document.getElementById(`${containerId}-otp-form`);
  const resendBtn = document.getElementById(`${containerId}-resend`);
  const feedback = document.getElementById(`${containerId}-feedback`);

  let pendingPayload = null;

  loginForm.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(loginForm);

    try {
      const result = await api("/api/auth/customer/login", {
        method: "POST",
        body: JSON.stringify({
          email: data.get("email")?.toString().trim().toLowerCase(),
          password: data.get("password")?.toString().trim()
        })
      });

      setSession("customer", result.token, result.user);
      holder.classList.add("hidden");
      onSuccess(getSession("customer"));
    } catch (error) {
      feedback.textContent = error.message || "فشل تسجيل الدخول";
      feedback.style.color = "#b51d2a";
    }
  };

  registerForm.onsubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData(registerForm);
    const body = {
      name: formData.get("name")?.toString().trim(),
      email: formData.get("email")?.toString().trim().toLowerCase(),
      phone: formData.get("phone")?.toString().trim(),
      password: formData.get("password")?.toString().trim()
    };

    try {
      const result = await api("/api/auth/customer/request-otp", {
        method: "POST",
        body: JSON.stringify(body)
      });

      pendingPayload = body;
      otpBox.classList.remove("hidden");
      feedback.textContent = result.devOtp
        ? `تم إرسال الكود. (وضع تجريبي) الكود: ${result.devOtp}`
        : "تم إرسال كود التحقق على الإيميل.";
      feedback.style.color = "#1a9c53";
    } catch (error) {
      feedback.textContent = error.message || "فشل إرسال الكود";
      feedback.style.color = "#b51d2a";
    }
  };

  otpForm.onsubmit = async (e) => {
    e.preventDefault();
    if (!pendingPayload) return;

    const code = new FormData(otpForm).get("code")?.toString().trim();
    try {
      const result = await api("/api/auth/customer/verify-otp", {
        method: "POST",
        body: JSON.stringify({ email: pendingPayload.email, code })
      });

      setSession("customer", result.token, result.user);
      holder.classList.add("hidden");
      onSuccess(getSession("customer"));
    } catch (error) {
      feedback.textContent = error.message || "فشل التحقق من الكود";
      feedback.style.color = "#b51d2a";
    }
  };

  resendBtn.onclick = async () => {
    if (!pendingPayload) return;

    try {
      const result = await api("/api/auth/customer/request-otp", {
        method: "POST",
        body: JSON.stringify(pendingPayload)
      });
      feedback.textContent = result.devOtp
        ? `تم إعادة إرسال الكود. (وضع تجريبي) الكود: ${result.devOtp}`
        : "تم إعادة إرسال الكود على الإيميل.";
      feedback.style.color = "#1a9c53";
    } catch (error) {
      feedback.textContent = error.message || "فشل إعادة إرسال الكود";
      feedback.style.color = "#b51d2a";
    }
  };
}
function renderOrderPage() {
  const panel = document.getElementById("order-panel");
  const form = document.getElementById("order-form");
  if (!panel || !form) return;

  renderCustomerAuth("customer-auth-order", (session) => {
    panel.classList.remove("hidden");

    const nameInput = form.querySelector("input[name='customerName']");
    const phoneInput = form.querySelector("input[name='phone']");
    const feedback = document.getElementById("order-feedback");

    if (nameInput && phoneInput) {
      nameInput.value = session.user.name;
      phoneInput.value = session.user.phone;
      phoneInput.readOnly = true;
    }

    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = new FormData(form);

      try {
        const result = await api(
          "/api/orders",
          {
            method: "POST",
            body: JSON.stringify({
              pickup: data.get("pickup")?.toString().trim(),
              dropoff: data.get("dropoff")?.toString().trim(),
              items: data.get("items")?.toString().trim(),
              notes: data.get("notes")?.toString().trim() || "-"
            })
          },
          "customer"
        );

        feedback.innerHTML = `تم تسجيل الطلب رقم <strong>${escapeHtml(result.order.orderCode)}</strong> بنجاح.`;
        feedback.style.color = "#1a9c53";
        form.reset();
        nameInput.value = session.user.name;
        phoneInput.value = session.user.phone;
        phoneInput.readOnly = true;
      } catch (error) {
        if (error.status === 401) {
          clearSession("customer");
          panel.classList.add("hidden");
          renderOrderPage();
          return;
        }
        feedback.textContent = error.message || "فشل تسجيل الطلب";
        feedback.style.color = "#b51d2a";
      }
    };

    const logout = document.getElementById("customer-logout-order");
    logout.onclick = () => {
      clearSession("customer");
      panel.classList.add("hidden");
      renderOrderPage();
    };
  });
}

function renderTrackPage() {
  const panel = document.getElementById("track-panel");
  const holder = document.getElementById("track-results");
  if (!panel || !holder) return;

  renderCustomerAuth("customer-auth-track", (session) => {
    panel.classList.remove("hidden");

    const draw = async () => {
      try {
        const result = await api("/api/orders/customer", {}, "customer");
        let orders = result.orders || [];

        orders = orders.sort((a, b) => {
          const aUrgent = a.status === "waiting_customer_approval" ? 0 : 1;
          const bUrgent = b.status === "waiting_customer_approval" ? 0 : 1;
          if (aUrgent !== bUrgent) return aUrgent - bUrgent;
          return new Date(b.createdAt) - new Date(a.createdAt);
        });

        if (!orders.length) {
          holder.innerHTML = `<article class="card"><p>لا يوجد طلبات حالياً لهذا الحساب.</p></article>`;
          return;
        }

        holder.innerHTML = orders
          .map((o) => {
            const approvalButtons = o.status === "waiting_customer_approval";
            return `
              <article class="card ${approvalButtons ? "price-urgent-card" : ""}">
                <h4>${escapeHtml(o.orderCode)} - ${escapeHtml(o.customerName)}</h4>
                ${approvalButtons ? `<div class="price-urgent-banner">تم تحديد السعر - مطلوب موافقتك الآن</div>` : ""}
                <p><strong>تاريخ الطلب:</strong> ${escapeHtml(formatDate(o.createdAt))}</p>
                <p><strong>الحالة:</strong> ${statusBadge(o.status)}</p>
                <p><strong>الدفع:</strong> كاش عند الاستلام</p>
                <p><strong>السعر:</strong> ${escapeHtml(money(o.price))}</p>
                <p><strong>مكان الاستلام / المحل:</strong> ${escapeHtml(o.pickup)}</p>
                <p><strong>العنوان النهائي للتوصيل:</strong> ${escapeHtml(o.dropoff)}</p>
                <p><strong>تفاصيل الطلب:</strong> ${escapeHtml(o.items)}</p>
                <p><strong>ملاحظات إضافية:</strong> ${escapeHtml(o.notes)}</p>
                ${approvalButtons ? `
                  <div class="price-box">
                    <p>هل توافق على السعر المحدد؟</p>
                    <div class="cta-row">
                      <button class="btn primary customer-decision" data-id="${o.id}" data-decision="accept">موافق</button>
                      <button class="btn danger customer-decision" data-id="${o.id}" data-decision="reject">رفض</button>
                    </div>
                  </div>
                ` : ""}
              </article>
            `;
          })
          .join("");

        holder.querySelectorAll(".customer-decision").forEach((btn) => {
          btn.onclick = async () => {
            const orderId = Number(btn.dataset.id);
            const decision = btn.dataset.decision;
            try {
              await api(
                `/api/orders/${orderId}/decision`,
                { method: "POST", body: JSON.stringify({ decision }) },
                "customer"
              );
              await draw();
            } catch (error) {
              alert(error.message || "تعذر تحديث الطلب");
            }
          };
        });
      } catch (error) {
        if (error.status === 401) {
          clearSession("customer");
          stopLiveUpdates("track");
          panel.classList.add("hidden");
          renderTrackPage();
          return;
        }
        holder.innerHTML = `<article class="card"><p>${escapeHtml(error.message || "فشل تحميل الطلبات")}</p></article>`;
      }
    };

    draw();
    startLiveUpdates("track", draw);

    const logout = document.getElementById("customer-logout-track");
    logout.onclick = () => {
      clearSession("customer");
      stopLiveUpdates("track");
      panel.classList.add("hidden");
      renderTrackPage();
    };
  });
}
function renderAdminPage() {
  const authHolder = document.getElementById("admin-auth");
  const appPanel = document.getElementById("admin-app");
  const driversPanel = document.getElementById("drivers-panel");
  if (!authHolder || !appPanel || !driversPanel) return;

  const session = getSession("admin");
  if (!session?.token) {
    stopLiveUpdates("admin");
    appPanel.classList.add("hidden");
    driversPanel.classList.add("hidden");
    authHolder.classList.remove("hidden");
    authHolder.innerHTML = `
      <div class="auth-box">
        <h2>تسجيل دخول الإدارة</h2>
        <form id="admin-login-form" class="grid-form">
          <label>اسم الدخول<input type="text" name="username" required></label>
          <label>كلمة المرور<input type="password" name="password" required></label>
          <button type="submit" class="btn primary">دخول</button>
        </form>
        <p id="admin-auth-feedback" class="feedback"></p>
      </div>
    `;

    const form = document.getElementById("admin-login-form");
    const feedback = document.getElementById("admin-auth-feedback");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = new FormData(form);
      try {
        const result = await api("/api/auth/admin/login", {
          method: "POST",
          body: JSON.stringify({
            username: data.get("username")?.toString().trim(),
            password: data.get("password")?.toString().trim()
          })
        });
        setSession("admin", result.token, result.user);
        renderAdminPage();
      } catch (error) {
        feedback.textContent = error.message || "فشل تسجيل الدخول";
        feedback.style.color = "#b51d2a";
      }
    };
    return;
  }

  authHolder.classList.add("hidden");
  appPanel.classList.remove("hidden");
  driversPanel.classList.remove("hidden");

  const ordersBody = document.getElementById("admin-orders");
  const driversBody = document.getElementById("drivers-table");

  const draw = async (force = false) => {
    const focused = document.activeElement;
    const editingOrdersTable = focused && typeof focused.closest === "function" && focused.closest("#admin-orders");
    if (!force && editingOrdersTable) return;

    try {
      const [ordersResult, driversResult] = await Promise.all([
        api("/api/admin/orders", {}, "admin"),
        api("/api/admin/drivers", {}, "admin")
      ]);

      const orders = ordersResult.orders || [];
      const drivers = driversResult.drivers || [];
      const activeDrivers = drivers.filter((d) => d.active);

      const summaryBox = document.getElementById("admin-summary");
      const driversReportBox = document.getElementById("drivers-report");

      const totalOrders = orders.length;
      const pricedOrders = orders.filter((o) => o.price !== null && o.price !== undefined);
      const totalMoney = pricedOrders.reduce((sum, o) => sum + Number(o.price || 0), 0);
      const deliveredMoney = orders
        .filter((o) => o.status === "delivered")
        .reduce((sum, o) => sum + Number(o.price || 0), 0);
      const waitingCustomer = orders.filter((o) => o.status === "waiting_customer_approval").length;

      if (summaryBox) {
        summaryBox.innerHTML = `
          <article class="stat-card"><h3>إجمالي الطلبات</h3><p>${totalOrders}</p></article>
          <article class="stat-card"><h3>إجمالي الفلوس (المسعّرة)</h3><p>${money(totalMoney)}</p></article>
          <article class="stat-card"><h3>فلوس الطلبات المسلّمة</h3><p>${money(deliveredMoney)}</p></article>
          <article class="stat-card"><h3>بانتظار موافقة العميل</h3><p>${waitingCustomer}</p></article>
        `;
      }

      if (driversReportBox) {
        if (!drivers.length) {
          driversReportBox.innerHTML = `<article class="card"><p>لا يوجد سواقين حتى الآن.</p></article>`;
        } else {
          driversReportBox.innerHTML = drivers
            .map((d) => {
              const driverOrders = orders.filter((o) => String(o.driverId || "") === String(d.id));
              const driverMoney = driverOrders.reduce((sum, o) => sum + Number(o.price || 0), 0);
              const deliveredCount = driverOrders.filter((o) => o.status === "delivered").length;

              const trips = driverOrders.length
                ? driverOrders
                    .map(
                      (o) => `<li>${escapeHtml(o.orderCode)} | ${escapeHtml(statusMap[o.status] || o.status)} | ${escapeHtml(money(o.price))}<br><small>${escapeHtml(o.pickup)} → ${escapeHtml(o.dropoff)}</small></li>`
                    )
                    .join("")
                : "<li>لا يوجد مشاوير.</li>";

              return `
                <article class="card driver-report-card">
                  <h4>${escapeHtml(d.name)} ${d.active ? "" : "(موقوف)"}</h4>
                  <p><strong>عدد الطلبات:</strong> ${driverOrders.length}</p>
                  <p><strong>عدد المشاوير المسلّمة:</strong> ${deliveredCount}</p>
                  <p><strong>إجمالي الفلوس:</strong> ${escapeHtml(money(driverMoney))}</p>
                  <details>
                    <summary>عرض المشاوير</summary>
                    <ul class="trip-list">${trips}</ul>
                  </details>
                </article>
              `;
            })
            .join("");
        }
      }

      if (!orders.length) {
        ordersBody.innerHTML = `<tr><td colspan="8">لا توجد طلبات حالياً</td></tr>`;
      } else {
        ordersBody.innerHTML = orders
          .map((o) => {
            const canAssign = o.customerDecision === "accepted";
            const statuses = canAssign
              ? adminStatusOptions
              : ["waiting_price", "waiting_customer_approval", "customer_rejected", "cancelled"];

            const statusOptions = statuses
              .map((s) => `<option value="${s}" ${s === o.status ? "selected" : ""}>${statusMap[s]}</option>`)
              .join("");

            const driverOptions = [{ id: "", name: "بدون تعيين" }, ...activeDrivers]
              .map((d) => `<option value="${d.id}" ${String(o.driverId || "") === String(d.id) ? "selected" : ""}>${escapeHtml(d.name)}</option>`)
              .join("");

            return `
              <tr>
                <td><strong>${escapeHtml(o.orderCode)}</strong><br><small>${escapeHtml(formatDate(o.createdAt))}</small></td>
                <td>${escapeHtml(o.customerName)}<br><small>${escapeHtml(o.phone)}</small></td>
                <td><small>من:</small> ${escapeHtml(o.pickup)}<br><small>إلى:</small> ${escapeHtml(o.dropoff)}</td>
                <td>${escapeHtml(o.items)}<br><small>ملاحظات: ${escapeHtml(o.notes)}</small></td>
                <td>
                  <input type="number" min="1" data-type="price" data-id="${o.id}" value="${o.price ?? ""}" placeholder="حدد السعر">
                  <small>${o.customerDecision === "accepted" ? "العميل وافق" : o.customerDecision === "rejected" ? "العميل رفض" : "بانتظار رد العميل"}</small>
                </td>
                <td>
                  ${statusBadge(o.status)}<br>
                  <select data-type="status" data-id="${o.id}">${statusOptions}</select>
                </td>
                <td>
                  <select data-type="driver" data-id="${o.id}">${driverOptions}</select>
                </td>
                <td><button class="btn primary save-order" data-id="${o.id}">حفظ</button></td>
              </tr>
            `;
          })
          .join("");
      }

      if (!drivers.length) {
        driversBody.innerHTML = `<tr><td colspan="4">لا يوجد سواقين مسجلين.</td></tr>`;
      } else {
        driversBody.innerHTML = drivers
          .map(
            (d) => `
              <tr>
                <td>${escapeHtml(d.name)}</td>
                <td>${escapeHtml(d.username)}</td>
                <td>${d.active ? "نشط" : "موقوف"}</td>
                <td>
                  <button class="btn ghost toggle-driver" data-id="${d.id}">${d.active ? "إيقاف" : "تفعيل"}</button>
                  <button class="btn danger delete-driver" data-id="${d.id}">حذف</button>
                </td>
              </tr>
            `
          )
          .join("");
      }

      ordersBody.querySelectorAll(".save-order").forEach((btn) => {
        btn.onclick = async () => {
          const id = Number(btn.dataset.id);
          const price = ordersBody.querySelector(`input[data-type='price'][data-id='${id}']`)?.value;
          const status = ordersBody.querySelector(`select[data-type='status'][data-id='${id}']`)?.value;
          const driverIdRaw = ordersBody.querySelector(`select[data-type='driver'][data-id='${id}']`)?.value;

          try {
            await api(
              `/api/admin/orders/${id}`,
              {
                method: "PATCH",
                body: JSON.stringify({
                  price: price ? Number(price) : null,
                  status,
                  driverId: driverIdRaw ? Number(driverIdRaw) : null
                })
              },
              "admin"
            );
            await draw(true);
          } catch (error) {
            alert(error.message || "تعذر حفظ الطلب");
          }
        };
      });

      driversBody.querySelectorAll(".toggle-driver").forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api(`/api/admin/drivers/${btn.dataset.id}/toggle`, { method: "PATCH" }, "admin");
            await draw(true);
          } catch (error) {
            alert(error.message || "تعذر تحديث السواق");
          }
        };
      });

      driversBody.querySelectorAll(".delete-driver").forEach((btn) => {
        btn.onclick = async () => {
          if (!confirm("متأكد إنك عايز تحذف السواق؟")) return;
          try {
            await api(`/api/admin/drivers/${btn.dataset.id}`, { method: "DELETE" }, "admin");
            await draw(true);
          } catch (error) {
            alert(error.message || "تعذر حذف السواق");
          }
        };
      });
    } catch (error) {
      if (error.status === 401) {
        clearSession("admin");
        stopLiveUpdates("admin");
        renderAdminPage();
        return;
      }
      ordersBody.innerHTML = `<tr><td colspan="8">${escapeHtml(error.message || "خطأ في تحميل الطلبات")}</td></tr>`;
    }
  };

  draw(true);
  startLiveUpdates("admin", () => draw(false));

  const addDriverForm = document.getElementById("add-driver-form");
  const driverFeedback = document.getElementById("driver-feedback");
  addDriverForm.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(addDriverForm);

    try {
      await api(
        "/api/admin/drivers",
        {
          method: "POST",
          body: JSON.stringify({
            name: data.get("name")?.toString().trim(),
            username: data.get("username")?.toString().trim(),
            password: data.get("password")?.toString().trim()
          })
        },
        "admin"
      );

      addDriverForm.reset();
      driverFeedback.textContent = "تمت إضافة السواق.";
      driverFeedback.style.color = "#1a9c53";
      await draw(true);
    } catch (error) {
      driverFeedback.textContent = error.message || "تعذر إضافة السواق";
      driverFeedback.style.color = "#b51d2a";
    }
  };

  const clearBtn = document.getElementById("clear-orders");
  clearBtn.onclick = async () => {
    if (!confirm("متأكد إنك عايز تمسح كل الطلبات؟")) return;
    try {
      await api("/api/admin/orders", { method: "DELETE" }, "admin");
      await draw(true);
    } catch (error) {
      alert(error.message || "تعذر مسح الطلبات");
    }
  };

  const logoutBtn = document.getElementById("admin-logout");
  logoutBtn.onclick = () => {
    clearSession("admin");
    stopLiveUpdates("admin");
    renderAdminPage();
  };
}

function renderDriverPage() {
  const authHolder = document.getElementById("driver-auth");
  const appPanel = document.getElementById("driver-app");
  const list = document.getElementById("driver-orders");
  const title = document.getElementById("driver-title");
  if (!authHolder || !appPanel || !list || !title) return;

  const session = getSession("driver");
  if (!session?.token) {
    stopLiveUpdates("driver");
    appPanel.classList.add("hidden");
    authHolder.classList.remove("hidden");
    authHolder.innerHTML = `
      <div class="auth-box">
        <h2>تسجيل دخول السواق</h2>
        <form id="driver-login-form" class="grid-form">
          <label>اسم الدخول<input type="text" name="username" required></label>
          <label>كلمة المرور<input type="password" name="password" required></label>
          <button type="submit" class="btn primary">دخول</button>
        </form>
        <p id="driver-auth-feedback" class="feedback"></p>
      </div>
    `;

    const form = document.getElementById("driver-login-form");
    const feedback = document.getElementById("driver-auth-feedback");

    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = new FormData(form);
      try {
        const result = await api("/api/auth/driver/login", {
          method: "POST",
          body: JSON.stringify({
            username: data.get("username")?.toString().trim(),
            password: data.get("password")?.toString().trim()
          })
        });
        setSession("driver", result.token, result.user);
        renderDriverPage();
      } catch (error) {
        feedback.textContent = error.message || "فشل تسجيل الدخول";
        feedback.style.color = "#b51d2a";
      }
    };
    return;
  }

  authHolder.classList.add("hidden");
  appPanel.classList.remove("hidden");

  const draw = async () => {
    try {
      const result = await api("/api/driver/orders", {}, "driver");
      const orders = result.orders || [];
      const user = getSession("driver")?.user;
      title.textContent = `طلبات السواق: ${user?.name || ""}`;

      if (!orders.length) {
        list.innerHTML = `<article class="card"><p>لا توجد طلبات حالياً.</p></article>`;
        return;
      }

      list.innerHTML = orders
        .map(
          (o) => `
            <article class="card">
              <h4>${escapeHtml(o.orderCode)} - ${escapeHtml(o.customerName)}</h4><p><strong>رقم الموبايل:</strong> <a href="tel:${escapeHtml(o.phone)}">${escapeHtml(o.phone)}</a></p>
              <p><strong>مكان الاستلام / المحل:</strong> ${escapeHtml(o.pickup)}</p>
              <p><strong>العنوان النهائي للتوصيل:</strong> ${escapeHtml(o.dropoff)}</p>
              <p><strong>تفاصيل الطلب:</strong> ${escapeHtml(o.items)}</p>
              <p><strong>ملاحظات إضافية:</strong> ${escapeHtml(o.notes)}</p>
              <p><strong>السعر:</strong> ${escapeHtml(money(o.price))}</p>
              <p><strong>الحالة:</strong> ${statusBadge(o.status)}</p>
              <div class="cta-row">
                <button class="btn ghost driver-status" data-id="${o.id}" data-status="picked">تم الاستلام</button>
                <button class="btn ghost driver-status" data-id="${o.id}" data-status="onway">في الطريق</button>
                <button class="btn primary driver-status" data-id="${o.id}" data-status="delivered">تم التسليم</button>
              </div>
            </article>
          `
        )
        .join("");

      list.querySelectorAll(".driver-status").forEach((btn) => {
        btn.onclick = async () => {
          const orderId = Number(btn.dataset.id);
          const status = btn.dataset.status;
          try {
            await api(
              `/api/driver/orders/${orderId}/status`,
              { method: "PATCH", body: JSON.stringify({ status }) },
              "driver"
            );
            await draw();
          } catch (error) {
            alert(error.message || "تعذر تحديث الحالة");
          }
        };
      });
    } catch (error) {
      if (error.status === 401) {
        clearSession("driver");
        stopLiveUpdates("driver");
        renderDriverPage();
        return;
      }
      list.innerHTML = `<article class="card"><p>${escapeHtml(error.message || "فشل تحميل الطلبات")}</p></article>`;
    }
  };

  draw();
  startLiveUpdates("driver", draw);

  const logoutBtn = document.getElementById("driver-logout");
  logoutBtn.onclick = () => {
    clearSession("driver");
    stopLiveUpdates("driver");
    renderDriverPage();
  };
}

function init() {
  setYear();
  renderOrderPage();
  renderTrackPage();
  renderAdminPage();
  renderDriverPage();
}

document.addEventListener("DOMContentLoaded", init);













