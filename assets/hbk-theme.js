/**
 * Heart Break Kids (HBK) Apparel - Master Theme JavaScript
 * Handles AJAX Cart Drawer, Free Shipping Bar, Quick-Add Size, Drawers & Anti-Collision
 */

(function () {
  'use strict';

  // --- Dynamic Configuration (hydrated from window.HBK_CONFIG in layout/theme.liquid) ---
  const RAW_CFG = window.HBK_CONFIG || {};
  const CONFIG = {
    shopName: RAW_CFG.shopName || 'Store',
    freeShippingThresholdCents: Number(RAW_CFG.freeShippingThresholdCents) || 7500,
    currencySymbol: RAW_CFG.currencySymbol || '$',
    promoCode: RAW_CFG.promoCode || '',
    routes: Object.assign({
      root: '/',
      cart: '/cart',
      cartAdd: '/cart/add',
      cartChange: '/cart/change',
      search: '/search',
      predictiveSearch: '/search/suggest',
      allProducts: '/collections/all'
    }, RAW_CFG.routes || {})
  };

  // --- DOM Elements Cache ---
  const DOM = {
    cartDrawer: document.getElementById('HbkCartDrawer'),
    cartBtn: document.getElementById('HbkCartBtn'),
    cartCountBadges: document.querySelectorAll('#HbkCartCount, #HbkDockCartCount, #HbkDrawerCount'),
    cartItemsContainer: document.getElementById('HbkCartItemsContainer'),
    cartSubtotal: document.getElementById('HbkCartSubtotal'),
    shippingMeter: document.getElementById('HbkShippingMeter'),
    shippingText: document.getElementById('HbkShippingText'),
    shippingFill: document.getElementById('HbkShippingFill'),
    mobileDrawer: document.getElementById('HbkMobileDrawer'),
    searchModal: document.getElementById('HbkSearchModal'),
    countdownTimer: document.getElementById('HbkCountdownTimer')
  };

  // --- Helper: Format Money ---
  function formatMoney(cents) {
    return CONFIG.currencySymbol + (cents / 100).toFixed(2);
  }

  // --- Cart Drawer Controller ---
  const CartDrawer = {
    isOpen: false,

    open() {
      if (!DOM.cartDrawer) return;
      DOM.cartDrawer.classList.add('active');
      document.body.style.overflow = 'hidden';
      this.isOpen = true;
    },

    close() {
      if (!DOM.cartDrawer) return;
      DOM.cartDrawer.classList.remove('active');
      document.body.style.overflow = '';
      this.isOpen = false;
    },

    toggle() {
      if (this.isOpen) {
        this.close();
      } else {
        this.open();
      }
    },

    // Fetch current cart from Shopify Cart API
    lastCart: null,
    noticeTimer: null,

    getVariantQtyInCart(variantId) {
      if (!this.lastCart || !Array.isArray(this.lastCart.items)) return 0;
      return this.lastCart.items.reduce((sum, item) => {
        const id = item.variant_id || item.id;
        return String(id) === String(variantId) ? sum + (Number(item.quantity) || 0) : sum;
      }, 0);
    },

    showNotice(message) {
      if (!DOM.cartItemsContainer || !message) return;
      let notice = DOM.cartItemsContainer.querySelector('.hbk-cart-notice');
      if (!notice) {
        notice = document.createElement('div');
        notice.className = 'hbk-cart-notice';
        notice.setAttribute('role', 'alert');
        DOM.cartItemsContainer.prepend(notice);
      }
      notice.textContent = message;
      notice.hidden = false;
      clearTimeout(this.noticeTimer);
      this.noticeTimer = setTimeout(() => {
        if (notice) notice.hidden = true;
      }, 5000);
    },

    async refresh() {
      try {
        const response = await fetch(`${CONFIG.routes.cart}.js`);
        if (!response.ok) return;
        const cart = await response.json();
        this.renderCart(cart);
      } catch (err) {
        console.warn('Shopify Cart API not reachable (local mode fallback):', err);
      }
    },

    // Add item via AJAX (strictly respects Shopify 422 stock limits)
    async addItem(variantId, quantity = 1, extraData = {}) {
      try {
        const response = await fetch(`${CONFIG.routes.cartAdd}.js`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: variantId, quantity: quantity })
        });

        if (response.ok) {
          await this.refresh();
          this.open();
          return { ok: true };
        }

        // Shopify rejected the add (e.g. 422 max inventory exceeded / sold out)
        if (response.status >= 400 && response.status < 500) {
          let errMsg = 'Maximum available stock reached for this item.';
          try {
            const errData = await response.json();
            if (errData && (errData.description || errData.message)) {
              errMsg = errData.description || errData.message;
            }
          } catch (parseErr) {}

          await this.refresh();
          if (typeof extraData.onError === 'function') {
            extraData.onError(errMsg);
          } else {
            this.open();
            this.showNotice(errMsg);
          }
          return { ok: false, error: errMsg };
        }

        // Non-4xx fallback for offline preview
        this.simulateLocalAdd(extraData, quantity);
        this.open();
        return { ok: false };
      } catch (err) {
        // Fallback simulation for local preview mode
        this.simulateLocalAdd(extraData, quantity);
        this.open();
        return { ok: false };
      }
    },

    // Change quantity of line item by delta (+1 / -1)
    async changeQuantity(lineKey, delta) {
      try {
        const currentItem = Array.from(document.querySelectorAll('.hbk-cart-item'))
          .find(el => el.dataset.key === lineKey);
        if (!currentItem) return;
        const qtyEl = currentItem.querySelector('.hbk-qty-val');
        const currentQty = parseInt(qtyEl?.textContent || '1', 10);
        const newQty = Math.max(0, currentQty + delta);

        await this.setLineQuantity(lineKey, newQty);
      } catch (err) {
        this.simulateLocalQtyChange(lineKey, 0);
      }
    },

    // Remove line item completely (sets Shopify quantity = 0)
    async removeItem(lineKey) {
      await this.setLineQuantity(lineKey, 0);
    },

    // Core Shopify /cart/change.js updater (strictly respects Shopify 422 stock limits)
    async setLineQuantity(lineKey, quantity) {
      try {
        const response = await fetch(`${CONFIG.routes.cartChange}.js`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: lineKey, quantity: quantity })
        });

        if (response.ok) {
          const updatedCart = await response.json();
          this.renderCart(updatedCart);
          return { ok: true };
        }

        if (response.status >= 400 && response.status < 500) {
          let errMsg = 'Maximum available stock reached for this item.';
          try {
            const errData = await response.json();
            if (errData && (errData.description || errData.message)) {
              errMsg = errData.description || errData.message;
            }
          } catch (parseErr) {}

          await this.refresh();
          this.showNotice(errMsg);
          return { ok: false, error: errMsg };
        }

        this.simulateLocalQtyChange(lineKey, quantity);
        return { ok: false };
      } catch (err) {
        this.simulateLocalQtyChange(lineKey, quantity);
        return { ok: false };
      }
    },

    // Update Shipping Meter
    updateShippingMeter(totalCents) {
      if (!DOM.shippingFill || !DOM.shippingText) return;
      const limit = Number(DOM.shippingMeter?.dataset?.threshold) || CONFIG.freeShippingThresholdCents;
      const percentage = Math.min(100, Math.round((totalCents / limit) * 100));

      DOM.shippingFill.style.width = `${percentage}%`;

      if (totalCents >= limit) {
        DOM.shippingText.innerHTML = `
          <span class="hbk-shipping-meter__unlocked">
            <span class="hbk-tag hbk-tag--lime">UNLOCKED</span> You earned <strong>FREE Express Shipping</strong>!
          </span>
        `;
      } else {
        const remaining = formatMoney(limit - totalCents);
        DOM.shippingText.innerHTML = `
          <span>Add <strong>${remaining}</strong> more for <strong>FREE Express Shipping</strong>!</span>
        `;
      }
    },

    // Render Cart HTML
    renderCart(cart) {
      this.lastCart = cart;
      // Update badge counts
      DOM.cartCountBadges.forEach(badge => {
        badge.textContent = cart.item_count;
      });

      // Update Subtotal
      if (DOM.cartSubtotal) {
        DOM.cartSubtotal.textContent = formatMoney(cart.total_price);
      }

      // Update Shipping Bar
      this.updateShippingMeter(cart.total_price);

      // Render Items
      if (!DOM.cartItemsContainer) return;

      if (!cart.items || cart.items.length === 0) {
        DOM.cartItemsContainer.innerHTML = `
          <div class="hbk-cart-empty">
            <div class="hbk-cart-empty__icon">
              <svg width="60" height="60" viewBox="0 0 24 24" fill="none" stroke="var(--hbk-red, #FF2A4D)" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path></svg>
            </div>
            <h4 class="hbk-cart-empty__title">YOUR STASH IS EMPTY</h4>
            <p class="hbk-cart-empty__desc">Don't miss our latest limited streetwear drops.</p>
            <a href="${CONFIG.routes.allProducts}" class="hbk-btn hbk-btn--primary js-toggle-cart">
              EXPLORE NEW DROPS &rarr;
            </a>
          </div>
        `;
        return;
      }

      let itemsHtml = '<div class="hbk-cart-items-list">';
      cart.items.forEach((item, index) => {
        itemsHtml += `
          <div class="hbk-cart-item" data-line="${index + 1}" data-key="${item.key}">
            <div class="hbk-cart-item__media">
              ${item.image ? `<img src="${item.image}" alt="${item.title}" width="80" height="100">` : ''}
            </div>
            <div class="hbk-cart-item__details">
              <h4 class="hbk-cart-item__title">
                <a href="${item.url || '#'}">${item.product_title || item.title}</a>
              </h4>
              ${item.variant_title && item.variant_title !== 'Default Title' ? `<div class="hbk-cart-item__variant">${item.variant_title}</div>` : ''}
              <div class="hbk-cart-item__price">${formatMoney(item.final_line_price || item.price * item.quantity)}</div>
              <div class="hbk-cart-item__actions">
                <div class="hbk-qty-stepper">
                  <button type="button" class="hbk-qty-btn js-qty-change" data-delta="-1" data-key="${item.key}">-</button>
                  <span class="hbk-qty-val">${item.quantity}</span>
                  <button type="button" class="hbk-qty-btn js-qty-change" data-delta="1" data-key="${item.key}">+</button>
                </div>
                <button type="button" class="hbk-cart-item__remove js-remove-item" data-key="${item.key}">REMOVE</button>
              </div>
            </div>
          </div>
        `;
      });
      itemsHtml += '</div>';

      DOM.cartItemsContainer.innerHTML = itemsHtml;
    },

    // Local simulation fallback for interactive previewing
    localCart: { items: [], total_price: 0, item_count: 0 },
    simulateLocalAdd(productData, quantity) {
      const parsed = parseFloat((productData.price || '0').replace(/[^0-9.]/g, ''));
      const priceCents = Number.isNaN(parsed) ? 0 : Math.round(parsed * 100);
      const existing = this.localCart.items.find(i => i.product_title === productData.productTitle && i.variant_title === productData.variantTitle);
      
      if (existing) {
        existing.quantity += quantity;
      } else {
        this.localCart.items.push({
          key: 'item_' + Date.now(),
          product_title: productData.productTitle || CONFIG.shopName,
          variant_title: productData.variantTitle || '',
          price: priceCents,
          quantity: quantity,
          image: productData.img || ''
        });
      }

      this.recalcLocalCart();
      this.renderCart(this.localCart);
    },

    simulateLocalQtyChange(key, newQtyOrDelta) {
      const item = this.localCart.items.find(i => i.key === key);
      if (!item) return;

      if (typeof newQtyOrDelta === 'number' && newQtyOrDelta <= 0) {
        this.localCart.items = this.localCart.items.filter(i => i.key !== key);
      } else if (typeof newQtyOrDelta === 'number') {
        item.quantity = newQtyOrDelta;
      }

      this.recalcLocalCart();
      this.renderCart(this.localCart);
    },

    recalcLocalCart() {
      let count = 0;
      let total = 0;
      this.localCart.items.forEach(i => {
        count += i.quantity;
        total += i.price * i.quantity;
      });
      this.localCart.item_count = count;
      this.localCart.total_price = total;
    }
  };

  // --- Initial Event Delegations ---
  function initEvents() {
    // 1. Cart Toggle Triggers
    document.addEventListener('click', (e) => {
      if (e.target.closest('.js-toggle-cart')) {
        e.preventDefault();
        CartDrawer.toggle();
      }

      // 2. Mobile Menu Toggle
      if (e.target.closest('.js-toggle-menu')) {
        e.preventDefault();
        if (DOM.mobileDrawer) {
          DOM.mobileDrawer.classList.toggle('active');
        }
      }

      // 3. Search Modal Toggle
      if (e.target.closest('.js-toggle-search')) {
        e.preventDefault();
        if (DOM.searchModal) {
          DOM.searchModal.classList.toggle('active');
          const input = DOM.searchModal.querySelector('.hbk-search-input');
          if (DOM.searchModal.classList.contains('active') && input) {
            setTimeout(() => input.focus(), 150);
          }
        }
      }

      // 3b. Open / Close Size Chart Popup Modal
      if (e.target.closest('.js-open-size-chart')) {
        e.preventDefault();
        const modal = document.getElementById('HbkSizeChartModal');
        if (modal) {
          modal.classList.add('active');
          modal.setAttribute('aria-hidden', 'false');
          document.body.style.overflow = 'hidden';
        }
      }

      if (e.target.closest('.js-close-size-chart')) {
        e.preventDefault();
        const modal = document.getElementById('HbkSizeChartModal');
        if (modal) {
          modal.classList.remove('active');
          modal.setAttribute('aria-hidden', 'true');
          document.body.style.overflow = '';
        }
      }

      // 4. Quick Add Size Button
      const quickAddBtn = e.target.closest('.js-quick-add');
      if (quickAddBtn) {
        e.preventDefault();
        const variantId = quickAddBtn.dataset.variantId;
        if (!variantId) return;
        const productTitle = quickAddBtn.dataset.productTitle || CONFIG.shopName;
        const variantTitle = quickAddBtn.dataset.variantTitle || quickAddBtn.textContent.trim();
        const price = quickAddBtn.dataset.price || '';
        const img = quickAddBtn.dataset.img || '';

        // Add subtle animation
        quickAddBtn.style.transform = 'scale(0.92)';
        setTimeout(() => quickAddBtn.style.transform = '', 150);

        CartDrawer.addItem(variantId, 1, { productTitle, variantTitle, price, img });
      }

      // 5. In-Cart Quantity Stepper
      const qtyBtn = e.target.closest('.js-qty-change');
      if (qtyBtn) {
        const delta = parseInt(qtyBtn.dataset.delta || '1', 10);
        const key = qtyBtn.dataset.key;
        CartDrawer.changeQuantity(key, delta);
      }

      // 6. In-Cart Remove Button
      const removeBtn = e.target.closest('.js-remove-item');
      if (removeBtn) {
        e.preventDefault();
        const key = removeBtn.dataset.key;
        removeBtn.disabled = true;
        removeBtn.textContent = 'REMOVING...';
        CartDrawer.removeItem(key);
      }

      // 7. In-Cart Discounted Upsell Add (Dynamic Shopify Variant)
      const upsellBtn = e.target.closest('.js-add-upsell');
      if (upsellBtn) {
        e.preventDefault();
        const variantId = upsellBtn.dataset.variantId;
        if (!variantId) return;
        const originalText = upsellBtn.textContent;
        upsellBtn.textContent = 'ADDED';
        upsellBtn.disabled = true;
        CartDrawer.addItem(variantId, 1, {
          productTitle: upsellBtn.dataset.productTitle || CONFIG.shopName,
          variantTitle: upsellBtn.dataset.variantTitle || '',
          price: upsellBtn.dataset.price || '',
          img: upsellBtn.dataset.img || ''
        }).finally(() => {
          setTimeout(() => {
            upsellBtn.textContent = originalText;
            upsellBtn.disabled = false;
          }, 1500);
        });
      }

      // 8. 1-Click Copy Promo Code
      const copyBtn = e.target.closest('.js-copy-code');
      if (copyBtn) {
        const code = copyBtn.dataset.code || CONFIG.promoCode;
        if (!code) return;
        navigator.clipboard?.writeText(code).then(() => {
          const textEl = copyBtn.querySelector('.js-copy-text');
          if (textEl) {
            const original = textEl.textContent;
            textEl.textContent = 'COPIED TO CLIPBOARD!';
            setTimeout(() => textEl.textContent = original, 2500);
          }
        });
      }

      // 9. Legacy single-option pill fallback (multi-option PDP handled by initProductOptions)
      const sizePill = e.target.closest('.hbk-size-pill:not(.js-variant-option)');
      if (sizePill && !sizePill.classList.contains('sold-out')) {
        const parent = sizePill.closest('.hbk-size-pills');
        if (parent) {
          parent.querySelectorAll('.hbk-size-pill').forEach(p => p.classList.remove('selected'));
          sizePill.classList.add('selected');
        }
        const variantInput = document.getElementById('HbkVariantId');
        if (variantInput && sizePill.dataset.variantId) {
          variantInput.value = sizePill.dataset.variantId;
        }
      }

      // 10. Legacy PDP Image Thumbnail Swap (fallback if .hbk-pdp__gallery controller is absent)
      const thumbBtn = e.target.closest('.hbk-pdp__thumb-btn');
      if (thumbBtn && !thumbBtn.closest('.hbk-pdp__gallery')) {
        const mainImg = document.getElementById('HbkMainProductImg');
        const newSrc = thumbBtn.dataset.imgSrc;
        if (mainImg && newSrc) {
          mainImg.src = newSrc;
          const parent = thumbBtn.closest('.hbk-pdp__thumbs');
          if (parent) {
            parent.querySelectorAll('.hbk-pdp__thumb-btn').forEach(b => b.classList.remove('active'));
            thumbBtn.classList.add('active');
          }
        }
      }

      // 11. Homepage Dynamic Collection Filter Tabs
      const tabBtn = e.target.closest('.hbk-tab-btn');
      if (tabBtn) {
        const filter = (tabBtn.dataset.filter || 'all').toLowerCase();
        const parent = tabBtn.closest('.hbk-filter-tabs');
        if (parent) {
          parent.querySelectorAll('.hbk-tab-btn').forEach(b => b.classList.remove('active'));
          tabBtn.classList.add('active');
        }

        const scope = tabBtn.closest('.hbk-section') || document;
        const cards = scope.querySelectorAll('.hbk-card');
        cards.forEach(card => {
          if (filter === 'all') {
            card.style.display = '';
          } else {
            const cols = (card.dataset.collections || '').toLowerCase();
            const pType = (card.dataset.productType || '').toLowerCase();
            if (cols.includes(`|${filter}|`) || pType === filter) {
              card.style.display = '';
            } else {
              card.style.display = 'none';
            }
          }
        });
      }
    });

    // PDP Quantity Helpers (enforce real Shopify inventory cap)
    function showPdpQtyNote(message) {
      const noteEl = document.getElementById('HbkPdpQtyNote');
      if (!noteEl) return;
      if (message) {
        noteEl.textContent = message;
        noteEl.hidden = false;
      } else {
        noteEl.textContent = '';
        noteEl.hidden = true;
      }
    }

    function getPdpMaxQty() {
      const input = document.getElementById('HbkPdpQty');
      if (!input || !input.hasAttribute('max')) return null;
      const parsed = parseInt(input.getAttribute('max'), 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }

    function syncPdpQtyState(showCapWarning) {
      const input = document.getElementById('HbkPdpQty');
      if (!input) return 1;
      const minusBtn = document.getElementById('HbkPdpQtyMinus');
      const plusBtn = document.getElementById('HbkPdpQtyPlus');
      const addBtn = document.getElementById('HbkAddToCartBtn');
      const isSoldOut = Boolean(addBtn && addBtn.disabled);
      const maxQty = getPdpMaxQty();

      let val = parseInt(input.value || '1', 10);
      if (Number.isNaN(val) || val < 1) val = 1;

      if (maxQty !== null && val > maxQty) {
        val = maxQty;
        if (showCapWarning) {
          showPdpQtyNote(`Only ${maxQty} available in stock.`);
        }
      } else if (showCapWarning) {
        showPdpQtyNote('');
      }

      input.value = val;
      if (minusBtn) minusBtn.disabled = isSoldOut || val <= 1;
      if (plusBtn) plusBtn.disabled = isSoldOut || (maxQty !== null && val >= maxQty);
      return val;
    }

    // Handle PDP Add To Cart Form (only intercepts Add to Cart button, never Shopify Buy with Shop)
    const pdpForm = document.getElementById('HbkAddToCartForm');
    if (pdpForm) {
      pdpForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const addBtn = document.getElementById('HbkAddToCartBtn');
        if (addBtn && addBtn.disabled) return;

        const variantId = document.getElementById('HbkVariantId')?.value;
        if (!variantId) return;

        const maxQty = getPdpMaxQty();
        let qty = syncPdpQtyState(true);

        if (maxQty !== null) {
          const inCart = CartDrawer.getVariantQtyInCart(variantId);
          const remaining = Math.max(0, maxQty - inCart);
          if (remaining <= 0) {
            showPdpQtyNote(`All ${maxQty} available already in your cart.`);
            return;
          }
          if (qty > remaining) {
            const input = document.getElementById('HbkPdpQty');
            if (input) input.value = remaining;
            syncPdpQtyState(false);
            showPdpQtyNote(`Only ${remaining} more available (${inCart} already in your cart).`);
            return;
          }
        }

        showPdpQtyNote('');
        const title = document.querySelector('.hbk-pdp__title')?.textContent || CONFIG.shopName;
        const price = document.getElementById('HbkPdpPrice')?.textContent || '';
        const img = document.getElementById('HbkMainProductImg')?.src || '';
        const selectedOpts = Array.from(document.querySelectorAll('#HbkProductOptions .js-variant-option.selected'))
          .map(b => b.dataset.optionValue)
          .join(' / ');

        CartDrawer.addItem(variantId, qty, {
          productTitle: title,
          variantTitle: selectedOpts || '',
          price,
          img,
          onError: (msg) => showPdpQtyNote(msg)
        });
      });
    }

    // PDP Quantity Buttons & Manual Input Clamping
    const pdpQtyInput = document.getElementById('HbkPdpQty');
    if (pdpQtyInput) {
      document.querySelectorAll('.js-pdp-qty-change').forEach(btn => {
        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          const delta = parseInt(btn.dataset.delta || '1', 10);
          const current = parseInt(pdpQtyInput.value || '1', 10) || 1;
          const maxQty = getPdpMaxQty();
          const next = current + delta;
          if (maxQty !== null && next > maxQty) {
            pdpQtyInput.value = maxQty;
            syncPdpQtyState(false);
            showPdpQtyNote(`Only ${maxQty} available in stock.`);
            return;
          }
          pdpQtyInput.value = Math.max(1, next);
          syncPdpQtyState(true);
        });
      });

      pdpQtyInput.addEventListener('input', () => {
        const raw = pdpQtyInput.value.trim();
        if (raw === '') return;
        syncPdpQtyState(true);
      });

      pdpQtyInput.addEventListener('change', () => {
        syncPdpQtyState(true);
      });

      syncPdpQtyState(false);
    }

    // Close on Escape Key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        CartDrawer.close();
        DOM.mobileDrawer?.classList.remove('active');
        DOM.searchModal?.classList.remove('active');
        const sizeModal = document.getElementById('HbkSizeChartModal');
        if (sizeModal && sizeModal.classList.contains('active')) {
          sizeModal.classList.remove('active');
          sizeModal.setAttribute('aria-hidden', 'true');
          document.body.style.overflow = '';
        }
      }
    });
  }

  // --- Dynamic Drop Countdown Timer (reads data-end-date ISO or data-hours from Hero Banner settings) ---
  function initCountdown() {
    const timerEl = DOM.countdownTimer;
    const hoursEl = document.getElementById('TimerHours');
    const minsEl = document.getElementById('TimerMins');
    const secsEl = document.getElementById('TimerSecs');
    if (!timerEl || !hoursEl || !minsEl || !secsEl) return;

    const endDateRaw = timerEl.dataset.endDate;
    const configuredHours = parseInt(timerEl.dataset.hours || '48', 10);
    let totalSeconds = (Number.isNaN(configuredHours) ? 48 : configuredHours) * 3600;

    if (endDateRaw) {
      const targetTs = Date.parse(endDateRaw);
      if (!Number.isNaN(targetTs)) {
        totalSeconds = Math.max(0, Math.floor((targetTs - Date.now()) / 1000));
      }
    }

    function renderTime(sec) {
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = sec % 60;
      hoursEl.textContent = String(h).padStart(2, '0');
      minsEl.textContent = String(m).padStart(2, '0');
      secsEl.textContent = String(s).padStart(2, '0');
    }

    renderTime(totalSeconds);
    setInterval(() => {
      if (totalSeconds <= 0) return;
      totalSeconds--;
      renderTime(totalSeconds);
    }, 1000);
  }

  // --- Anti-Collision Watcher for Third-Party Chat/Rewards Widgets ---
  function enforceAntiCollision() {
    const isMobile = window.innerWidth <= 768;
    const selectors = [
      '#shopify-chat',
      'shopify-chat',
      '#dummy-chat-button-iframe',
      '.fera-floating-widget',
      '#privy-container',
      '.klaviyo-form'
    ];

    selectors.forEach(sel => {
      const el = document.querySelector(sel);
      if (el) {
        if (isMobile) {
          el.style.setProperty('bottom', '74px', 'important');
        } else {
          el.style.removeProperty('bottom');
        }
      }
    });
  }

  // --- Live Predictive Search (As You Type + Enter For Full Page) ---
  function initPredictiveSearch() {
    const input = document.getElementById('HbkLiveSearchInput');
    const resultsEl = document.getElementById('HbkPredictiveResults');
    const quickTags = document.getElementById('HbkSearchQuickTags');
    const clearBtn = document.getElementById('HbkSearchClear');
    if (!input || !resultsEl) return;

    let debounceTimer = null;
    let activeController = null;

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function formatPriceStr(val) {
      if (val === undefined || val === null || val === '') return '';
      const num = parseFloat(val);
      if (Number.isNaN(num)) return escapeHtml(val);
      return CONFIG.currencySymbol + num.toFixed(2);
    }

    function resetResults() {
      resultsEl.hidden = true;
      resultsEl.innerHTML = '';
      if (quickTags) quickTags.hidden = false;
      if (clearBtn) clearBtn.hidden = true;
    }

    async function runSearch(query) {
      if (activeController) activeController.abort();
      activeController = new AbortController();

      resultsEl.hidden = false;
      if (quickTags) quickTags.hidden = true;
      resultsEl.innerHTML = '<div class="hbk-predictive__status">Searching catalog...</div>';

      try {
        const searchBase = CONFIG.routes.search;
        const url = `${CONFIG.routes.predictiveSearch}.json?q=${encodeURIComponent(query)}&resources[type]=product,collection&resources[limit]=6&resources[options][unavailable_products]=last`;
        const res = await fetch(url, { signal: activeController.signal });
        if (!res.ok) throw new Error('Search request failed');
        const data = await res.json();
        const resources = data?.resources?.results || {};
        const products = resources.products || [];
        const collections = resources.collections || [];

        if (products.length === 0 && collections.length === 0) {
          resultsEl.innerHTML = `
            <div class="hbk-predictive__empty">
              <p>No live matches found for <strong>"${escapeHtml(query)}"</strong>.</p>
              <a href="${searchBase}?type=product&q=${encodeURIComponent(query)}" class="hbk-btn hbk-btn--outline hbk-btn--sm">
                SEARCH FULL CATALOG &rarr;
              </a>
            </div>
          `;
          return;
        }

        let html = '';

        if (collections.length > 0) {
          html += '<div class="hbk-predictive__group"><div class="hbk-predictive__label">COLLECTIONS</div><div class="hbk-predictive__pills">';
          collections.forEach(c => {
            html += `<a href="${escapeHtml(c.url)}" class="hbk-pill">${escapeHtml(c.title)}</a>`;
          });
          html += '</div></div>';
        }

        if (products.length > 0) {
          html += '<div class="hbk-predictive__group"><div class="hbk-predictive__label">PRODUCTS</div><div class="hbk-predictive__grid">';
          products.forEach(p => {
            const img = p.featured_image?.url || p.image || '';
            const price = formatPriceStr(p.price);
            const compare = (p.compare_at_price_max && parseFloat(p.compare_at_price_max) > parseFloat(p.price))
              ? `<span class="hbk-predictive__compare">${formatPriceStr(p.compare_at_price_max)}</span>`
              : '';
            html += `
              <a href="${escapeHtml(p.url)}" class="hbk-predictive__item">
                <div class="hbk-predictive__thumb">
                  ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.title)}" loading="lazy">` : ''}
                </div>
                <div class="hbk-predictive__info">
                  <div class="hbk-predictive__title">${escapeHtml(p.title)}</div>
                  <div class="hbk-predictive__price">${price} ${compare}</div>
                </div>
              </a>
            `;
          });
          html += '</div></div>';
        }

        html += `
          <div class="hbk-predictive__footer">
            <a href="${searchBase}?type=product&q=${encodeURIComponent(query)}" class="hbk-btn hbk-btn--primary hbk-btn--full">
              VIEW ALL RESULTS FOR &ldquo;${escapeHtml(query)}&rdquo; &rarr;
            </a>
          </div>
        `;

        resultsEl.innerHTML = html;
      } catch (err) {
        if (err.name === 'AbortError') return;
        resultsEl.innerHTML = `
          <div class="hbk-predictive__empty">
            <a href="${CONFIG.routes.search}?type=product&q=${encodeURIComponent(query)}" class="hbk-btn hbk-btn--primary hbk-btn--sm">
              PRESS ENTER TO SEARCH &ldquo;${escapeHtml(query)}&rdquo; &rarr;
            </a>
          </div>
        `;
      }
    }

    input.addEventListener('input', () => {
      const q = input.value.trim();
      if (clearBtn) clearBtn.hidden = q.length === 0;
      clearTimeout(debounceTimer);
      if (q.length < 1) {
        if (activeController) activeController.abort();
        resetResults();
        return;
      }
      debounceTimer = setTimeout(() => runSearch(q), 180);
    });

    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        input.value = '';
        resetResults();
        input.focus();
      });
    }
  }

  // --- PDP Multi-Image Color-Filtered Gallery (Arrows, Counter, Swipe & Keyboard) ---
  function initPdpGallery() {
    const galleryEl = document.getElementById('HbkPdpGallery') || document.querySelector('.hbk-pdp__gallery');
    const stageEl = document.getElementById('HbkPdpStage') || galleryEl?.querySelector('.hbk-pdp__main-image-wrap');
    const mainImg = document.getElementById('HbkMainProductImg');
    if (!galleryEl || !mainImg) return null;

    const thumbsWrap = document.getElementById('HbkPdpThumbs') || galleryEl.querySelector('.hbk-pdp__thumbs');
    const counterEl = document.getElementById('HbkPdpGalleryCounter');
    const prevBtn = galleryEl.querySelector('.js-pdp-gallery-prev');
    const nextBtn = galleryEl.querySelector('.js-pdp-gallery-next');
    const allThumbs = thumbsWrap ? Array.from(thumbsWrap.querySelectorAll('.hbk-pdp__thumb-btn')) : [];

    let colorOptIndex = parseInt(galleryEl.dataset.colorOptIndex || '0', 10);
    if (!colorOptIndex) {
      const colorPills = document.querySelector('#HbkProductOptions .hbk-color-pills');
      const colorGroup = colorPills ? colorPills.closest('[data-option-group]') : null;
      if (colorGroup) colorOptIndex = parseInt(colorGroup.dataset.optionGroup || '0', 10);
    }

    const filterEnabled = galleryEl.dataset.filterByColor === 'false' ? false : colorOptIndex > 0;

    function normalizeColor(str) {
      return String(str || '').trim().toLowerCase();
    }

    function normalizeImgKey(url) {
      if (!url) return '';
      try {
        const clean = String(url).split('?')[0];
        const parts = clean.split('/');
        return (parts[parts.length - 1] || '').toLowerCase();
      } catch (err) {
        return '';
      }
    }

    // Client-side failsafe: ensure every thumbnail has a valid color group even if Liquid attrs were absent/unmatched
    function ensureThumbColorGroups() {
      if (!allThumbs.length || !colorOptIndex) return false;

      const existingColors = new Set();
      allThumbs.forEach(btn => {
        const c = normalizeColor(btn.dataset.mediaColor);
        if (c && c !== '__all__') existingColors.add(c);
      });
      if (existingColors.size >= 2) return false;

      const jsonEl = document.getElementById('HbkProductVariantsJson');
      if (!jsonEl) return false;
      let variants = [];
      try {
        variants = JSON.parse(jsonEl.textContent || '[]');
      } catch (err) {
        return false;
      }
      if (!variants.length) return false;

      const mediaIdToColor = new Map();
      const imgKeyToColor = new Map();
      const colorValues = [];
      const anchoredColors = new Set();

      variants.forEach(v => {
        const col = String(v['option' + colorOptIndex] || '').trim();
        if (!col) return;
        if (!colorValues.includes(col)) colorValues.push(col);
        if (v.featured_media_id) {
          mediaIdToColor.set(String(v.featured_media_id), col);
          anchoredColors.add(normalizeColor(col));
        }
        const imgKey = normalizeImgKey(v.featured_image);
        if (imgKey) {
          imgKeyToColor.set(imgKey, col);
          anchoredColors.add(normalizeColor(col));
        }
      });

      const sortedColors = colorValues.slice().sort((a, b) => b.length - a.length);
      let currentSeqColor = '';
      let assignedAny = false;

      allThumbs.forEach(btn => {
        const mid = btn.dataset.mediaId ? String(btn.dataset.mediaId) : '';
        const imgKey = normalizeImgKey(btn.dataset.imgSrc || btn.querySelector('img')?.src || '');
        const directColor = (mid && mediaIdToColor.get(mid)) || (imgKey && imgKeyToColor.get(imgKey)) || '';

        if (directColor) {
          btn.dataset.mediaColor = directColor;
          currentSeqColor = directColor;
          assignedAny = true;
          return;
        }

        const altRaw = (btn.dataset.imgAlt || btn.querySelector('img')?.alt || '').toLowerCase().trim();
        const altPadded = ' ' + altRaw.replace(/[-_/|,.\(\)\[\]]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
        const isShared = altRaw === 'all' || altRaw === 'shared' || altRaw.includes('[all]') ||
          altPadded.includes(' all colors ') || altPadded.includes(' shared ') ||
          altPadded.includes(' size chart ') || altPadded.includes(' size guide ');

        if (isShared) {
          btn.dataset.mediaColor = '__all__';
          return;
        }

        let altColor = '';
        for (let i = 0; i < sortedColors.length; i++) {
          const c = sortedColors[i];
          const cPadded = ' ' + c.toLowerCase().replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
          if (altPadded.includes(cPadded)) {
            altColor = c;
            break;
          }
        }

        if (altColor) {
          btn.dataset.mediaColor = altColor;
          currentSeqColor = altColor;
          assignedAny = true;
        } else if (currentSeqColor && anchoredColors.size >= 2) {
          btn.dataset.mediaColor = currentSeqColor;
          assignedAny = true;
        } else {
          btn.dataset.mediaColor = '__all__';
        }
      });

      return assignedAny;
    }

    const computedClientGroups = ensureThumbColorGroups();

    function getVisibleThumbs() {
      return allThumbs.filter(btn => !btn.hidden);
    }

    function syncControls(visibleCount) {
      const hasMultiple = visibleCount > 1;
      if (prevBtn) prevBtn.hidden = !hasMultiple;
      if (nextBtn) nextBtn.hidden = !hasMultiple;
      if (counterEl) counterEl.hidden = !hasMultiple;
      if (thumbsWrap) thumbsWrap.hidden = !hasMultiple;
    }

    function setMainImage(src, alt) {
      if (!src) return;
      if (mainImg.src !== src) {
        mainImg.classList.add('is-swapping');
        mainImg.removeAttribute('srcset');
        mainImg.removeAttribute('sizes');
        mainImg.src = src;
        setTimeout(() => mainImg.classList.remove('is-swapping'), 160);
      }
      if (alt) mainImg.alt = alt;
    }

    function selectThumb(thumb, scrollIntoView) {
      if (!thumb) return;
      const visible = getVisibleThumbs();
      const idx = visible.indexOf(thumb);

      allThumbs.forEach(b => {
        const isCurrent = b === thumb;
        b.classList.toggle('active', isCurrent);
        if (isCurrent) {
          b.setAttribute('aria-current', 'true');
        } else {
          b.removeAttribute('aria-current');
        }
      });

      const videoStage = document.getElementById('HbkPdpVideoStage');
      const mediaType = thumb.dataset.mediaType || 'image';

      if (videoStage && (mediaType === 'video' || mediaType === 'external_video')) {
        const prevVideo = videoStage.querySelector('video');
        if (prevVideo) {
          try { prevVideo.pause(); } catch (err) {}
        }
        videoStage.innerHTML = '';
        const tpl = galleryEl.querySelector(`.js-pdp-media-template[data-media-id="${thumb.dataset.mediaId}"]`);
        if (tpl && tpl.content) {
          videoStage.appendChild(tpl.content.cloneNode(true));
          mainImg.hidden = true;
          videoStage.hidden = false;
          const mountedVid = videoStage.querySelector('video');
          if (mountedVid) {
            mountedVid.muted = true;
            mountedVid.play().catch(() => {});
          }
        } else {
          videoStage.hidden = true;
          mainImg.hidden = false;
          setMainImage(thumb.dataset.imgSrc, thumb.dataset.imgAlt || thumb.querySelector('img')?.alt);
        }
      } else {
        if (videoStage) {
          const prevVideo = videoStage.querySelector('video');
          if (prevVideo) {
            try { prevVideo.pause(); } catch (err) {}
          }
          videoStage.innerHTML = '';
          videoStage.hidden = true;
        }
        mainImg.hidden = false;
        setMainImage(thumb.dataset.imgSrc, thumb.dataset.imgAlt || thumb.querySelector('img')?.alt);
      }

      if (counterEl && visible.length > 0) {
        counterEl.textContent = `${(idx >= 0 ? idx : 0) + 1} / ${visible.length}`;
      }

      if (scrollIntoView && thumbsWrap && !thumbsWrap.hidden) {
        try {
          thumb.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        } catch (err) {}
      }
    }

    function filterByColor(colorName, preferredMediaId, fallbackImgUrl) {
      const targetColorNorm = normalizeColor(colorName);
      galleryEl.dataset.activeColor = colorName || '';

      if (!allThumbs.length) {
        if (fallbackImgUrl) setMainImage(fallbackImgUrl);
        return;
      }

      if (filterEnabled && targetColorNorm) {
        let matchCount = 0;
        allThumbs.forEach(btn => {
          const group = btn.dataset.mediaColor || '__all__';
          const matches = normalizeColor(group) === targetColorNorm || group === '__all__';
          btn.hidden = !matches;
          if (matches) matchCount += 1;
        });
        // Safety fallback: never leave the gallery empty
        if (matchCount === 0) {
          allThumbs.forEach(btn => { btn.hidden = false; });
        }
      } else {
        allThumbs.forEach(btn => { btn.hidden = false; });
      }

      const visible = getVisibleThumbs();
      syncControls(visible.length);

      let targetThumb = null;
      if (preferredMediaId) {
        targetThumb = visible.find(btn => String(btn.dataset.mediaId) === String(preferredMediaId)) || null;
      }
      if (!targetThumb && fallbackImgUrl) {
        const targetKey = normalizeImgKey(fallbackImgUrl);
        if (targetKey) {
          targetThumb = visible.find(btn => normalizeImgKey(btn.dataset.imgSrc) === targetKey) || null;
        }
      }
      if (!targetThumb && targetColorNorm) {
        targetThumb = visible.find(btn => normalizeColor(btn.dataset.mediaColor) === targetColorNorm) || null;
      }
      if (!targetThumb && visible.length > 0) {
        targetThumb = visible[0];
      }

      if (targetThumb) {
        selectThumb(targetThumb, false);
        if (thumbsWrap && !thumbsWrap.hidden) {
          try {
            targetThumb.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'start' });
          } catch (err) {}
        }
      } else if (fallbackImgUrl) {
        setMainImage(fallbackImgUrl);
      }
    }

    function selectByMediaId(mediaId, fallbackImgUrl) {
      const visible = getVisibleThumbs();
      const target = mediaId
        ? visible.find(btn => String(btn.dataset.mediaId) === String(mediaId))
        : null;
      if (target) {
        selectThumb(target, true);
      } else if (fallbackImgUrl) {
        setMainImage(fallbackImgUrl);
      }
    }

    function step(delta) {
      const visible = getVisibleThumbs();
      if (visible.length <= 1) return;
      let activeIdx = visible.findIndex(btn => btn.classList.contains('active'));
      if (activeIdx < 0) activeIdx = 0;
      const nextIdx = (activeIdx + delta + visible.length) % visible.length;
      selectThumb(visible[nextIdx], true);
    }

    // Thumbnail clicks
    if (thumbsWrap) {
      thumbsWrap.addEventListener('click', (e) => {
        const btn = e.target.closest('.hbk-pdp__thumb-btn');
        if (!btn || btn.hidden) return;
        selectThumb(btn, true);
      });
    }

    // Prev / Next arrow buttons
    if (prevBtn) prevBtn.addEventListener('click', () => step(-1));
    if (nextBtn) nextBtn.addEventListener('click', () => step(1));

    // Keyboard navigation when focused inside gallery
    galleryEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
      }
    });

    // Touch swipe on main image stage (mobile)
    if (stageEl) {
      let touchStartX = 0;
      let touchStartY = 0;
      let trackingTouch = false;

      stageEl.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        if (e.target.closest('.hbk-pdp__nav-btn')) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        trackingTouch = true;
      }, { passive: true });

      stageEl.addEventListener('touchend', (e) => {
        if (!trackingTouch || !e.changedTouches || !e.changedTouches.length) return;
        trackingTouch = false;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          step(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
    }

    return {
      colorOptIndex,
      filterEnabled,
      computedClientGroups,
      filterByColor,
      selectByMediaId,
      step
    };
  }

  // --- Dynamic Shopify Multi-Option Variant Resolver (PDP) ---
  function initProductOptions(pdpGallery) {
    const jsonEl = document.getElementById('HbkProductVariantsJson');
    const optionsWrap = document.getElementById('HbkProductOptions');
    if (!jsonEl || !optionsWrap) return;

    let variants = [];
    try {
      variants = JSON.parse(jsonEl.textContent || '[]');
    } catch (err) {
      return;
    }
    if (!variants.length) return;

    const variantInput = document.getElementById('HbkVariantId');
    const priceEl = document.getElementById('HbkPdpPrice');
    const compareEl = document.getElementById('HbkPdpComparePrice');
    const saveEl = document.getElementById('HbkPdpSaveBadge');
    const skuEl = document.getElementById('HbkPdpSku');
    const stockEl = document.getElementById('HbkPdpStock');
    const addBtn = document.getElementById('HbkAddToCartBtn');
    const dynCheckout = document.getElementById('HbkDynamicCheckout');
    const mainImg = document.getElementById('HbkMainProductImg');

    const galleryEl = document.getElementById('HbkPdpGallery');
    let lastFilteredColor = galleryEl ? (galleryEl.dataset.activeColor || '') : '';
    let lastVariantMediaId = null;

    function getSelectedOptions() {
      const selected = {};
      optionsWrap.querySelectorAll('[data-option-group]').forEach(group => {
        const pos = parseInt(group.dataset.optionGroup, 10);
        const activeBtn = group.querySelector('.js-variant-option.selected');
        if (activeBtn) {
          selected['option' + pos] = activeBtn.dataset.optionValue;
        }
      });
      return selected;
    }

    function findMatchingVariant(selected) {
      return variants.find(v => {
        if (selected.option1 !== undefined && v.option1 !== selected.option1) return false;
        if (selected.option2 !== undefined && v.option2 !== selected.option2) return false;
        if (selected.option3 !== undefined && v.option3 !== selected.option3) return false;
        return true;
      });
    }

    function updateOptionAvailability(selected) {
      optionsWrap.querySelectorAll('[data-option-group]').forEach(group => {
        const pos = parseInt(group.dataset.optionGroup, 10);
        group.querySelectorAll('.js-variant-option').forEach(btn => {
          const val = btn.dataset.optionValue;
          const test = Object.assign({}, selected);
          test['option' + pos] = val;
          // For option 1, check if ANY variant with this option1 is available
          let hasAvailable;
          if (pos === 1) {
            hasAvailable = variants.some(v => v.option1 === val && v.available);
          } else {
            const match = findMatchingVariant(test);
            hasAvailable = Boolean(match && match.available);
          }
          btn.classList.toggle('sold-out', !hasAvailable);
        });
      });
    }

    function applyVariant(variant, selectedOpts) {
      if (!variant) {
        if (pdpGallery && pdpGallery.colorOptIndex > 0 && selectedOpts) {
          const fallbackColor = selectedOpts['option' + pdpGallery.colorOptIndex] || '';
          if (fallbackColor && fallbackColor !== lastFilteredColor) {
            const anyOfColor = variants.find(v => v['option' + pdpGallery.colorOptIndex] === fallbackColor && v.featured_media_id);
            pdpGallery.filterByColor(fallbackColor, anyOfColor ? anyOfColor.featured_media_id : null, anyOfColor ? anyOfColor.featured_image : null);
            lastFilteredColor = fallbackColor;
          }
        }
        if (addBtn) {
          addBtn.disabled = true;
          addBtn.textContent = 'UNAVAILABLE';
        }
        const qtyMinus = document.getElementById('HbkPdpQtyMinus');
        const qtyPlus = document.getElementById('HbkPdpQtyPlus');
        if (qtyMinus) qtyMinus.disabled = true;
        if (qtyPlus) qtyPlus.disabled = true;
        if (dynCheckout) dynCheckout.style.display = 'none';
        if (stockEl) {
          stockEl.innerHTML = '<span class="hbk-pulse-dot hbk-pulse-dot--red"></span><span><strong>Unavailable</strong> in this combination</span>';
        }
        return;
      }

      if (variantInput) {
        variantInput.value = variant.id;
        variantInput.dispatchEvent(new Event('change', { bubbles: true }));
      }

      if (priceEl && variant.price_formatted) {
        priceEl.textContent = variant.price_formatted;
      }

      if (compareEl && saveEl) {
        if (variant.compare_at_price && variant.compare_at_price > variant.price) {
          compareEl.textContent = variant.compare_at_price_formatted || '';
          compareEl.hidden = false;
          saveEl.textContent = 'SAVE ' + (variant.save_formatted || '');
          saveEl.hidden = false;
        } else {
          compareEl.hidden = true;
          saveEl.hidden = true;
        }
      }

      if (skuEl) {
        if (variant.sku) {
          skuEl.textContent = 'SKU: ' + variant.sku;
          skuEl.hidden = false;
        } else {
          skuEl.hidden = true;
        }
      }

      if (stockEl) {
        if (variant.available) {
          if (variant.inventory_management === 'shopify' && variant.inventory_quantity > 0 && variant.inventory_quantity <= 5) {
            stockEl.innerHTML = `<span class="hbk-pulse-dot hbk-pulse-dot--red"></span><span><strong>Only ${variant.inventory_quantity} left in stock!</strong></span>`;
          } else {
            stockEl.innerHTML = '<span class="hbk-pulse-dot"></span><span><strong>In stock</strong> &mdash; ready to ship</span>';
          }
        } else {
          stockEl.innerHTML = '<span class="hbk-pulse-dot hbk-pulse-dot--red"></span><span><strong>Sold Out</strong> in this selection</span>';
        }
      }

      if (addBtn) {
        addBtn.disabled = !variant.available;
        addBtn.innerHTML = variant.available ? 'ADD TO STASH &rarr;' : 'SOLD OUT';
      }

      // Sync PDP Quantity Stepper max cap with selected variant's live Shopify stock
      const qtyInput = document.getElementById('HbkPdpQty');
      const qtyMinus = document.getElementById('HbkPdpQtyMinus');
      const qtyPlus = document.getElementById('HbkPdpQtyPlus');
      const qtyNote = document.getElementById('HbkPdpQtyNote');
      if (qtyNote) {
        qtyNote.textContent = '';
        qtyNote.hidden = true;
      }
      if (qtyInput) {
        const isTrackedDeny = variant.inventory_management === 'shopify' && variant.inventory_policy !== 'continue';
        const maxStock = isTrackedDeny ? Math.max(0, Number(variant.inventory_quantity || 0)) : null;

        if (maxStock !== null && maxStock > 0) {
          qtyInput.setAttribute('max', String(maxStock));
        } else {
          qtyInput.removeAttribute('max');
        }

        let currentQty = parseInt(qtyInput.value || '1', 10);
        if (Number.isNaN(currentQty) || currentQty < 1) currentQty = 1;
        if (maxStock !== null && maxStock > 0 && currentQty > maxStock) {
          currentQty = maxStock;
        }
        qtyInput.value = currentQty;

        if (qtyMinus) qtyMinus.disabled = !variant.available || currentQty <= 1;
        if (qtyPlus) qtyPlus.disabled = !variant.available || (maxStock !== null && currentQty >= maxStock);
      }

      if (dynCheckout) {
        dynCheckout.style.display = variant.available ? '' : 'none';
      }

      if (pdpGallery && pdpGallery.colorOptIndex > 0) {
        const selectedColor = variant['option' + pdpGallery.colorOptIndex] || '';
        if (selectedColor && selectedColor !== lastFilteredColor) {
          pdpGallery.filterByColor(selectedColor, variant.featured_media_id, variant.featured_image);
          lastFilteredColor = selectedColor;
          lastVariantMediaId = variant.featured_media_id || null;
        }
      } else if (pdpGallery && variant.featured_media_id && variant.featured_media_id !== lastVariantMediaId) {
        pdpGallery.selectByMediaId(variant.featured_media_id, variant.featured_image);
        lastVariantMediaId = variant.featured_media_id;
      } else if (mainImg && variant.featured_image && !pdpGallery) {
        mainImg.src = variant.featured_image;
      }

      try {
        const url = new URL(window.location.href);
        url.searchParams.set('variant', variant.id);
        window.history.replaceState({}, '', url.toString());
      } catch (e) {}
    }

    optionsWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('.js-variant-option');
      if (!btn) return;

      const pos = btn.dataset.optionPosition;
      const val = btn.dataset.optionValue;
      const group = btn.closest('[data-option-group]');

      if (group) {
        group.querySelectorAll('.js-variant-option').forEach(b => {
          b.classList.remove('selected');
          b.setAttribute('aria-pressed', 'false');
        });
        btn.classList.add('selected');
        btn.setAttribute('aria-pressed', 'true');
      }

      const labelEl = optionsWrap.querySelector(`[data-selected-label="${pos}"]`);
      if (labelEl) labelEl.textContent = val;

      const swatchDot = optionsWrap.querySelector(`[data-selected-swatch="${pos}"]`);
      if (swatchDot && btn.dataset.swatchColor) {
        swatchDot.style.background = btn.dataset.swatchColor;
      }

      const selected = getSelectedOptions();
      const matched = findMatchingVariant(selected);
      updateOptionAvailability(selected);
      applyVariant(matched, selected);
    });

    // Run initial availability marking & ensure initial color gallery filter is synced
    const initialSelected = getSelectedOptions();
    updateOptionAvailability(initialSelected);
    if (pdpGallery && pdpGallery.colorOptIndex > 0) {
      const initialColor = initialSelected['option' + pdpGallery.colorOptIndex] || '';
      const initialVariant = findMatchingVariant(initialSelected);
      if (initialColor && (pdpGallery.computedClientGroups || !lastFilteredColor)) {
        pdpGallery.filterByColor(
          initialColor,
          initialVariant ? initialVariant.featured_media_id : null,
          initialVariant ? initialVariant.featured_image : null
        );
        lastFilteredColor = initialColor;
      }
    }
  }

  // --- HBK Full-Zip Monster Hoodie Launch Intro (60fps V-Curve Peel + Click & Drag, 100% Silent) ---
  function initZipperIntro() {
    const root = document.getElementById('HbkZipIntro');
    if (!root) return;

    const docEl = document.documentElement;
    const freq = root.dataset.frequency || 'session';
    const isReplay = (window.location.search || '').indexOf('replay_intro=1') !== -1;

    if (!isReplay && docEl.classList.contains('hbk-intro-seen')) {
      root.remove();
      return;
    }

    const leftFlap = document.getElementById('HbkZipLeft');
    const rightFlap = document.getElementById('HbkZipRight');
    const svg = document.getElementById('HbkZipSvg');
    const shadowL = document.getElementById('HbkZipShadowL');
    const shadowR = document.getElementById('HbkZipShadowR');
    const tapeL = document.getElementById('HbkZipTapeL');
    const tapeR = document.getElementById('HbkZipTapeR');
    const teethGroup = document.getElementById('HbkZipTeeth');
    const handleWrap = document.getElementById('HbkZipHandleWrap');
    const handleBtn = document.getElementById('HbkZipHandle');
    const skipBtn = document.getElementById('HbkZipSkip');

    if (!leftFlap || !rightFlap || !svg || !handleWrap || !handleBtn) return;

    docEl.classList.add('hbk-intro-locked');

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const TOOTH_STEP = 10;
    const CURVE_SAMPLES = 18;

    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let startY = Math.max(58, Math.round(vh * (vh <= 800 ? 0.085 : 0.12)));
    let endY = vh + 80;
    let progress = 0;
    let animRaf = null;
    let finished = false;
    let teethPool = [];

    function markSeen() {
      try {
        if (freq !== 'always') {
          sessionStorage.setItem('hbk_zip_intro_seen', '1');
          localStorage.setItem('hbk_zip_intro_seen_ts', String(Date.now()));
        }
      } catch (e) {}
    }

    function finishIntro(instantFade) {
      if (finished) return;
      finished = true;
      if (animRaf) cancelAnimationFrame(animRaf);
      markSeen();
      docEl.classList.remove('hbk-intro-locked');
      docEl.classList.add('hbk-intro-seen');

      if (instantFade) {
        root.classList.add('is-fading-out');
        setTimeout(() => root.remove(), 360);
      } else {
        root.style.pointerEvents = 'none';
        root.classList.add('is-fading-out');
        setTimeout(() => root.remove(), 340);
      }
    }

    function buildTeeth() {
      vw = window.innerWidth;
      vh = window.innerHeight;
      startY = Math.max(58, Math.round(vh * (vh <= 800 ? 0.085 : 0.12)));
      endY = vh + 80;

      svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
      teethGroup.innerHTML = '';
      teethPool = [];

      const count = Math.ceil(vh / TOOTH_STEP) + 2;
      for (let i = 0; i < count; i++) {
        const yPos = i * TOOTH_STEP;
        const side = i % 2 === 0 ? -1 : 1;
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('width', '9');
        rect.setAttribute('height', '4.6');
        rect.setAttribute('rx', '1.8');
        rect.setAttribute('fill', 'url(#hbkChromeTooth)');
        rect.setAttribute('stroke', 'rgba(12,12,16,0.65)');
        rect.setAttribute('stroke-width', '0.7');
        teethGroup.appendChild(rect);
        teethPool.push({ el: rect, y: yPos, side });
      }
    }

    // Compute horizontal peel spread (in px) for a point at vertical coordinate y <= sliderY
    function spreadAt(y, sliderY, p) {
      if (p <= 0.0005 || y >= sliderY) return 0;
      const u = Math.max(0, Math.min(1, (sliderY - y) / Math.max(sliderY, 1)));
      const maxSpread = vw * 0.58 * Math.pow(Math.min(1, p * 1.12), 0.78);
      return maxSpread * Math.pow(u, 1.48);
    }

    function renderProgress(p) {
      progress = Math.max(0, Math.min(1, p));
      const cx = vw * 0.5;
      const sliderY = startY + (endY - startY) * progress;
      // After 76% unzip, sweep remaining lower flaps cleanly off left/right edges
      const baseSweep = progress > 0.76 ? ((progress - 0.76) / 0.24) * (vw * 0.58) : 0;

      const leftPts = ['0px 0px'];
      const rightPts = [];
      let pathL = '';
      let pathR = '';
      let tapePathL = '';
      let tapePathR = '';

      const clampedSliderY = Math.min(vh, sliderY);

      for (let i = 0; i <= CURVE_SAMPLES; i++) {
        const frac = i / CURVE_SAMPLES;
        const y = frac * clampedSliderY;
        const dx = spreadAt(y, sliderY, progress) + baseSweep;
        const lx = cx - dx;
        const rx = cx + dx;

        leftPts.push(`${lx.toFixed(1)}px ${y.toFixed(1)}px`);
        rightPts.unshift(`${rx.toFixed(1)}px ${y.toFixed(1)}px`);

        const cmd = i === 0 ? 'M' : 'L';
        pathL += `${cmd}${lx.toFixed(1)},${y.toFixed(1)} `;
        pathR += `${cmd}${rx.toFixed(1)},${y.toFixed(1)} `;
        tapePathL += `${cmd}${(lx - 6).toFixed(1)},${y.toFixed(1)} `;
        tapePathR += `${cmd}${(rx + 6).toFixed(1)},${y.toFixed(1)} `;
      }

      if (clampedSliderY < vh) {
        const sealedL = cx - baseSweep;
        const sealedR = cx + baseSweep;
        leftPts.push(`${sealedL.toFixed(1)}px ${vh}px`);
        rightPts.unshift(`${sealedR.toFixed(1)}px ${vh}px`);

        pathL += `L${sealedL.toFixed(1)},${vh}`;
        pathR += `L${sealedR.toFixed(1)},${vh}`;
        tapePathL += `L${(sealedL - 6).toFixed(1)},${vh}`;
        tapePathR += `L${(sealedR + 6).toFixed(1)},${vh}`;
      }

      leftPts.push(`0px ${vh}px`);
      rightPts.unshift(`${vw}px ${vh}px`);
      rightPts.unshift(`${vw}px 0px`);

      leftFlap.style.clipPath = `polygon(${leftPts.join(',')})`;
      rightFlap.style.clipPath = `polygon(${rightPts.join(',')})`;

      shadowL.setAttribute('d', pathL);
      shadowR.setAttribute('d', pathR);
      const shadowOpacity = progress < 0.02 ? 0.25 : Math.min(0.95, 0.25 + progress * 1.4);
      shadowL.style.opacity = String(shadowOpacity);
      shadowR.style.opacity = String(shadowOpacity);

      tapeL.setAttribute('d', tapePathL);
      tapeR.setAttribute('d', tapePathR);

      // Update individual metallic teeth along sealed seam & curved peel edges
      for (let i = 0; i < teethPool.length; i++) {
        const t = teethPool[i];
        let x;
        let angle = 0;

        if (t.y >= sliderY - 4) {
          x = cx + t.side * (baseSweep + 2.8) - 4.5;
        } else {
          const dx = spreadAt(t.y, sliderY, progress) + baseSweep;
          const dxNext = spreadAt(Math.min(sliderY, t.y + TOOTH_STEP), sliderY, progress) + baseSweep;
          const slope = (dx - dxNext) / TOOTH_STEP;
          angle = Math.atan(slope) * (180 / Math.PI) * t.side;
          x = cx + t.side * (dx + 2.5) - 4.5;
        }

        if (x < -24 || x > vw + 24) {
          t.el.setAttribute('visibility', 'hidden');
        } else {
          t.el.setAttribute('visibility', 'visible');
          t.el.setAttribute('transform', `translate(${x.toFixed(1)}, ${(t.y - 2.3).toFixed(1)}) rotate(${angle.toFixed(1)}, 4.5, 2.3)`);
        }
      }

      // Move Chrome HBK Slider & Pull Tab
      handleWrap.style.transform = `translate3d(-50%, ${(sliderY - 22).toFixed(1)}px, 0)`;
      if (progress > 0.88) {
        const fade = String(Math.max(0, 1 - (progress - 0.88) / 0.12));
        handleWrap.style.opacity = fade;
        svg.style.opacity = fade;
      } else {
        handleWrap.style.opacity = '1';
        svg.style.opacity = '1';
      }
    }

    function animateTo(target, durationMs, onDone) {
      if (animRaf) cancelAnimationFrame(animRaf);
      const from = progress;
      const startTime = performance.now();

      function easeInOutCubic(x) {
        return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
      }

      function step(now) {
        const raw = Math.min(1, (now - startTime) / Math.max(1, durationMs));
        const eased = target > from ? easeInOutCubic(raw) : (1 - Math.pow(1 - raw, 3));
        renderProgress(from + (target - from) * eased);
        if (raw < 1) {
          animRaf = requestAnimationFrame(step);
        } else {
          animRaf = null;
          if (onDone) onDone();
        }
      }

      animRaf = requestAnimationFrame(step);
    }

    function triggerFullUnzip() {
      if (finished) return;
      if (prefersReducedMotion) {
        finishIntro(true);
        return;
      }
      const duration = Math.max(380, Math.round((1 - progress) * 1050));
      animateTo(1, duration, () => finishIntro(false));
    }

    // Pointer / Touch Click + Drag Physics on HBK Zipper Pull Tag
    let isPointerDown = false;
    let hasDragged = false;
    let dragStartY = 0;
    let dragStartProgress = 0;
    let lastClientY = 0;
    let lastTs = 0;
    let velocityY = 0;

    handleBtn.addEventListener('pointerdown', (e) => {
      if (finished) return;
      if (animRaf) {
        cancelAnimationFrame(animRaf);
        animRaf = null;
      }
      isPointerDown = true;
      hasDragged = false;
      dragStartY = e.clientY;
      dragStartProgress = progress;
      lastClientY = e.clientY;
      lastTs = performance.now();
      velocityY = 0;
      handleBtn.classList.add('is-dragging');
      try { handleBtn.setPointerCapture(e.pointerId); } catch (err) {}
    });

    handleBtn.addEventListener('pointermove', (e) => {
      if (!isPointerDown || finished) return;
      const dy = e.clientY - dragStartY;
      if (Math.abs(dy) > 6) hasDragged = true;
      if (!hasDragged) return;

      const now = performance.now();
      const dt = Math.max(1, now - lastTs);
      velocityY = (e.clientY - lastClientY) / dt; // px per ms
      lastClientY = e.clientY;
      lastTs = now;

      const travel = Math.max(1, endY - startY);
      const nextP = Math.max(0, Math.min(1, dragStartProgress + dy / travel));
      renderProgress(nextP);
    });

    function onPointerEnd(e) {
      if (!isPointerDown || finished) return;
      isPointerDown = false;
      handleBtn.classList.remove('is-dragging');
      try { handleBtn.releasePointerCapture(e.pointerId); } catch (err) {}

      if (!hasDragged) {
        triggerFullUnzip();
      } else if (progress >= 0.35 || velocityY > 0.55) {
        triggerFullUnzip();
      } else {
        // Spring back shut if released early
        animateTo(0, 300);
      }
    }

    handleBtn.addEventListener('pointerup', onPointerEnd);
    handleBtn.addEventListener('pointercancel', onPointerEnd);

    // Keyboard activation on HBK zipper tag
    handleBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerFullUnzip();
      }
    });

    // Discreet Skip button + Escape key
    if (skipBtn) {
      skipBtn.addEventListener('click', (e) => {
        e.preventDefault();
        finishIntro(true);
      });
    }

    document.addEventListener('keydown', (e) => {
      if (!finished && e.key === 'Escape') {
        finishIntro(true);
      }
    });

    // Build initial state & handle viewport resize
    buildTeeth();
    renderProgress(0);

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      if (finished) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        buildTeeth();
        renderProgress(progress);
      }, 100);
    });
  }

  // =========================================================================
  // 8. INTERACTIVE PRODUCT CARDS (IN-CARD COLOR SWITCH & TWO-STEP QUICK ADD)
  // =========================================================================
  function initProductCards() {
    const WISHLIST_STORAGE_KEY = 'hbk_wishlist_v1';

    function slugifyColor(str) {
      return String(str || '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    }

    function loadWishlist() {
      try {
        const raw = localStorage.getItem(WISHLIST_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(parsed) ? parsed : []);
      } catch (err) {
        return new Set();
      }
    }

    function saveWishlist(set) {
      try {
        localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(Array.from(set)));
      } catch (err) {}
    }

    function syncWishlistButtons(favSet) {
      const favorites = favSet || loadWishlist();
      document.querySelectorAll('.js-card-wishlist').forEach((btn) => {
        const key = btn.dataset.wishlistKey;
        if (!key) return;
        const isFav = favorites.has(key);
        btn.classList.toggle('active', isFav);
        btn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
        btn.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
      });
    }

    // Restore favorited hearts on load
    syncWishlistButtons();

    function getCardData(card) {
      if (card._hbkCardData !== undefined) return card._hbkCardData;
      const script = card.querySelector('.js-card-variants-json');
      if (!script) {
        card._hbkCardData = null;
        return null;
      }
      try {
        card._hbkCardData = JSON.parse(script.textContent);
      } catch (err) {
        card._hbkCardData = null;
      }
      return card._hbkCardData;
    }

    function findCardVariant(variants, color, size, preferAvailable) {
      if (!Array.isArray(variants) || !variants.length) return null;
      const matches = variants.filter((v) => {
        const colorOk = !color || v.color === color;
        const sizeOk = !size || v.size === size;
        return colorOk && sizeOk;
      });
      if (!matches.length) return null;
      if (preferAvailable) {
        const avail = matches.find((v) => v.available);
        if (avail) return avail;
      }
      return matches[0];
    }

    function setSizeHeading(card, text) {
      const heading = card.querySelector('.js-card-size-heading');
      if (heading) heading.textContent = text;
    }

    function clearCardSizeSelection(card) {
      delete card.dataset.selectedSize;
      delete card.dataset.selectedVariantId;
      card.querySelectorAll('.js-card-size-select').forEach((btn) => {
        btn.classList.remove('is-selected');
        btn.setAttribute('aria-pressed', 'false');
      });
      const addBtn = card.querySelector('.js-card-add-btn');
      if (addBtn) {
        addBtn.classList.remove('is-ready');
        addBtn.setAttribute('title', 'Add to cart');
        const chip = addBtn.querySelector('.js-card-size-chip');
        if (chip) {
          chip.textContent = '';
          chip.hidden = true;
        }
      }
      setSizeHeading(card, card.classList.contains('is-size-prompt-open') ? 'SELECT A SIZE FIRST:' : 'SELECT SIZE:');
    }

    function armCardForSize(card, variant, sizeVal) {
      card.dataset.selectedSize = sizeVal;
      card.dataset.selectedVariantId = String(variant.id);

      card.querySelectorAll('.js-card-size-select').forEach((btn) => {
        const isMatch = btn.dataset.sizeValue === sizeVal && !btn.disabled;
        btn.classList.toggle('is-selected', isMatch);
        btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
      });

      const addBtn = card.querySelector('.js-card-add-btn');
      if (addBtn) {
        addBtn.classList.add('is-ready');
        addBtn.dataset.variantId = String(variant.id);
        if (variant.title) addBtn.dataset.variantTitle = variant.title;
        if (variant.priceFormatted) addBtn.dataset.price = variant.priceFormatted;
        if (variant.img200) addBtn.dataset.img = variant.img200;
        addBtn.setAttribute('title', `Add size ${sizeVal} to cart`);
        addBtn.setAttribute('aria-label', `Add size ${sizeVal} to cart`);

        const chip = addBtn.querySelector('.js-card-size-chip');
        if (chip) {
          chip.textContent = sizeVal;
          chip.hidden = false;
        }
      }

      setSizeHeading(card, `SIZE ${sizeVal} SELECTED — TAP CART`);
    }

    function closeOpenSizePrompts(exceptCard) {
      document.querySelectorAll('.hbk-card.is-size-prompt-open').forEach((openCard) => {
        if (openCard === exceptCard) return;
        openCard.classList.remove('is-size-prompt-open');
        if (openCard.dataset.selectedSize) {
          setSizeHeading(openCard, `SIZE ${openCard.dataset.selectedSize} SELECTED — TAP CART`);
        } else {
          setSizeHeading(openCard, 'SELECT SIZE:');
        }
      });
    }

    function applyColorSwitch(card, newColor) {
      const data = getCardData(card);
      if (!data || !Array.isArray(data.variants)) return;

      if (!card.dataset.initialColor) {
        card.dataset.initialColor = card.dataset.selectedColor || '';
      }

      const prevSize = card.dataset.selectedSize || '';
      const matchedPrevSize = prevSize
        ? findCardVariant(data.variants, newColor, prevSize, true)
        : null;
      const hasAvailPrevSize = Boolean(matchedPrevSize && matchedPrevSize.available);
      const displayVariant = hasAvailPrevSize
        ? matchedPrevSize
        : findCardVariant(data.variants, newColor, '', true);

      if (!displayVariant) return;

      card.dataset.selectedColor = newColor;

      // 1. Active swatch dot highlight
      card.querySelectorAll('.js-card-color-select').forEach((dot) => {
        const isActive = dot.dataset.colorValue === newColor;
        dot.classList.toggle('hbk-swatch-dot--active', isActive);
        dot.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      });

      // 2. Title & product links
      const baseTitle = data.baseTitle || '';
      const titleText = newColor && !baseTitle.toLowerCase().includes(newColor.toLowerCase())
        ? `${baseTitle} — ${newColor}`
        : baseTitle;

      const titleLink = card.querySelector('.js-card-title-link');
      if (titleLink && titleText) titleLink.textContent = titleText;

      if (displayVariant.url) {
        card.querySelectorAll('.js-card-link').forEach((link) => {
          link.setAttribute('href', displayVariant.url);
        });
      }

      // 3. Primary image & color-scoped next/hover photo
      card.classList.remove('is-photo-previewed');
      const colorImgVariant = displayVariant.img600
        ? displayVariant
        : data.variants.find((v) => v.color === newColor && v.img600);
      const primaryImg = card.querySelector('.js-card-primary-img');
      if (primaryImg && colorImgVariant && colorImgVariant.img600) {
        primaryImg.removeAttribute('srcset');
        primaryImg.removeAttribute('sizes');
        primaryImg.src = colorImgVariant.img600;
        if (titleText) primaryImg.alt = titleText;
      }
      const addBtnForImg = card.querySelector('.js-card-add-btn');
      if (addBtnForImg && colorImgVariant && colorImgVariant.img200) {
        addBtnForImg.dataset.img = colorImgVariant.img200;
      }
      const secondaryImg = card.querySelector('.js-card-secondary-img');
      if (secondaryImg) {
        const nextMedia = findNextMediaForColor(
          data,
          newColor,
          colorImgVariant ? colorImgVariant.featuredMediaId : null
        );
        if (nextMedia && nextMedia.img600) {
          secondaryImg.removeAttribute('srcset');
          secondaryImg.removeAttribute('sizes');
          secondaryImg.src = nextMedia.img600;
          if (titleText) secondaryImg.alt = `${titleText} alternate view`;
          secondaryImg.hidden = false;
          secondaryImg.style.display = '';
        } else {
          secondaryImg.hidden = true;
          secondaryImg.removeAttribute('src');
          secondaryImg.removeAttribute('srcset');
          secondaryImg.removeAttribute('sizes');
        }
      }

      // 4. Price, compare-at price, and sale badge
      const priceEl = card.querySelector('.js-card-price');
      if (priceEl && displayVariant.priceFormatted) {
        priceEl.textContent = displayVariant.priceFormatted;
      }
      const compareEl = card.querySelector('.js-card-compare-price');
      const isOnSale = Boolean(
        displayVariant.comparePrice && displayVariant.comparePrice > displayVariant.price
      );
      if (compareEl) {
        if (isOnSale && displayVariant.compareFormatted) {
          compareEl.textContent = displayVariant.compareFormatted;
          compareEl.hidden = false;
        } else {
          compareEl.textContent = '';
          compareEl.hidden = true;
        }
      }
      const saleBadge = card.querySelector('.js-card-sale-badge');
      if (saleBadge) {
        saleBadge.hidden = !isOnSale;
      }

      // 5. Refresh size availability buttons for the newly selected color
      if (data.hasSizes) {
        card.querySelectorAll('.js-card-size-select').forEach((sizeBtn) => {
          const sz = sizeBtn.dataset.sizeValue;
          const v = findCardVariant(data.variants, newColor, sz, true);
          if (v && v.available) {
            sizeBtn.disabled = false;
            sizeBtn.classList.remove('hbk-size-btn--soldout');
            sizeBtn.dataset.variantId = String(v.id);
            sizeBtn.removeAttribute('title');
          } else {
            sizeBtn.disabled = true;
            sizeBtn.classList.add('hbk-size-btn--soldout');
            delete sizeBtn.dataset.variantId;
            sizeBtn.setAttribute('title', 'Sold Out');
          }
        });

        if (hasAvailPrevSize) {
          armCardForSize(card, matchedPrevSize, prevSize);
        } else {
          clearCardSizeSelection(card);
        }
      } else {
        // Color-only product (no sizes): immediately update cart button payload
        const addBtn = card.querySelector('.js-card-add-btn');
        if (addBtn) {
          addBtn.dataset.variantId = String(displayVariant.id);
          if (displayVariant.title) addBtn.dataset.variantTitle = displayVariant.title;
          if (displayVariant.priceFormatted) addBtn.dataset.price = displayVariant.priceFormatted;
          if (displayVariant.img200) addBtn.dataset.img = displayVariant.img200;
          if (titleText) addBtn.setAttribute('aria-label', `Add ${titleText} to cart`);
        }
      }
      // 6. Sync favorite heart key & filled state for the newly selected color
      const wishlistBtn = card.querySelector('.js-card-wishlist');
      if (wishlistBtn && card.dataset.productId) {
        const colorSlug = slugifyColor(newColor);
        const nextKey = colorSlug ? `${card.dataset.productId}-${colorSlug}` : card.dataset.productId;
        wishlistBtn.dataset.wishlistKey = nextKey;
        const isFav = loadWishlist().has(nextKey);
        wishlistBtn.classList.toggle('active', isFav);
        wishlistBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
        wishlistBtn.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
      }
    }

    function findNextMediaForColor(data, color, primaryMediaId) {
      const mediaList = Array.isArray(data.media) ? data.media : [];
      if (mediaList.length <= 1) return null;

      const colorNorm = String(color || '').trim().toLowerCase();
      const otherColorMediaIds = new Set();
      (data.variants || []).forEach((v) => {
        if (v.featuredMediaId && String(v.color || '').trim().toLowerCase() !== colorNorm) {
          otherColorMediaIds.add(String(v.featuredMediaId));
        }
      });

      const primaryIdStr = primaryMediaId ? String(primaryMediaId) : '';
      const primaryIdx = primaryIdStr
        ? mediaList.findIndex((m) => String(m.id) === primaryIdStr)
        : -1;

      // 1. Immediate next sequential photo if not anchored to another color
      if (primaryIdx >= 0 && primaryIdx + 1 < mediaList.length) {
        const candidate = mediaList[primaryIdx + 1];
        if (candidate && !otherColorMediaIds.has(String(candidate.id))) {
          return candidate;
        }
      }

      // 2. Word-boundary alt-text match for this color
      if (colorNorm) {
        const colPadded = ' ' + colorNorm.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
        for (let i = 0; i < mediaList.length; i++) {
          const m = mediaList[i];
          if (String(m.id) === primaryIdStr || otherColorMediaIds.has(String(m.id))) continue;
          const altPadded = ' ' + String(m.alt || '').toLowerCase().replace(/[-_/|,.\(\)\[\]]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
          if (altPadded.includes(colPadded)) {
            return m;
          }
        }
      }

      return null;
    }

    function clearPhotoPreviews(exceptCard) {
      document.querySelectorAll('.hbk-card.is-photo-previewed').forEach((previewCard) => {
        if (previewCard === exceptCard) return;
        previewCard.classList.remove('is-photo-previewed');
      });
    }

    let lastPointerType = '';
    document.addEventListener('pointerdown', (e) => {
      lastPointerType = e.pointerType || '';
    }, { passive: true });

    document.addEventListener('click', (e) => {
      // 0. Favorite / Wishlist heart click (fills heart solid & persists)
      const wishlistBtn = e.target.closest('.js-card-wishlist');
      if (wishlistBtn) {
        e.preventDefault();
        e.stopPropagation();
        const key = wishlistBtn.dataset.wishlistKey;
        if (!key) {
          const next = !wishlistBtn.classList.contains('active');
          wishlistBtn.classList.toggle('active', next);
          wishlistBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
          return;
        }
        const favorites = loadWishlist();
        if (favorites.has(key)) {
          favorites.delete(key);
        } else {
          favorites.add(key);
        }
        saveWishlist(favorites);
        syncWishlistButtons(favorites);
        return;
      }

      // 0b. Mobile / Touch Photo Tap: 1st tap previews next photo, 2nd tap opens product page
      const imgLink = e.target.closest('.hbk-card__img-link');
      if (imgLink) {
        const card = imgLink.closest('.hbk-card');
        const isTouchTap = lastPointerType === 'touch' || lastPointerType === 'pen' ||
          !window.matchMedia('(hover: hover) and (pointer: fine)').matches;
        if (card && isTouchTap) {
          const secImg = card.querySelector('.js-card-secondary-img');
          const hasNextPhoto = Boolean(secImg && !secImg.hidden && secImg.getAttribute('src'));
          if (hasNextPhoto && !card.classList.contains('is-photo-previewed')) {
            e.preventDefault();
            clearPhotoPreviews(card);
            closeOpenSizePrompts(null);
            card.classList.add('is-photo-previewed');
            return;
          }
        }
        return;
      }

      // A. In-card color swatch click
      const colorBtn = e.target.closest('.js-card-color-select');
      if (colorBtn) {
        e.preventDefault();
        e.stopPropagation();
        const card = colorBtn.closest('.hbk-card');
        if (!card) return;
        const newColor = colorBtn.dataset.colorValue;
        if (newColor) applyColorSwitch(card, newColor);
        return;
      }

      // B. In-card size select click (select-only; does NOT add to cart)
      const sizeBtn = e.target.closest('.js-card-size-select');
      if (sizeBtn) {
        e.preventDefault();
        e.stopPropagation();
        if (sizeBtn.disabled || sizeBtn.classList.contains('hbk-size-btn--soldout')) return;
        const card = sizeBtn.closest('.hbk-card');
        if (!card) return;

        const sizeVal = sizeBtn.dataset.sizeValue;
        const data = getCardData(card);
        const activeColor = card.dataset.selectedColor || '';
        let variant = data
          ? findCardVariant(data.variants, activeColor, sizeVal, true)
          : null;

        if (!variant && sizeBtn.dataset.variantId) {
          const addBtn = card.querySelector('.js-card-add-btn');
          variant = {
            id: sizeBtn.dataset.variantId,
            title: activeColor ? `${activeColor} / ${sizeVal}` : sizeVal,
            priceFormatted: addBtn?.dataset.price || '',
            img200: addBtn?.dataset.img || ''
          };
        }
        if (!variant) return;

        armCardForSize(card, variant, sizeVal);
        return;
      }

      // C. Close size prompt tray button
      const closeBtn = e.target.closest('.js-card-size-close');
      if (closeBtn) {
        e.preventDefault();
        e.stopPropagation();
        const card = closeBtn.closest('.hbk-card');
        if (card) {
          card.classList.remove('is-size-prompt-open');
          if (card.dataset.selectedSize) {
            setSizeHeading(card, `SIZE ${card.dataset.selectedSize} SELECTED — TAP CART`);
          } else {
            setSizeHeading(card, 'SELECT SIZE:');
          }
        }
        return;
      }

      // D. Icon-only Add-to-Cart button click
      const addBtn = e.target.closest('.js-card-add-btn');
      if (addBtn) {
        e.preventDefault();
        e.stopPropagation();
        if (addBtn.disabled) return;
        const card = addBtn.closest('.hbk-card');
        if (!card) return;

        const hasSizes = card.dataset.hasSizes === 'true';

        // If product has sizes and none is selected yet -> open the size picker tray
        if (hasSizes && !card.dataset.selectedSize) {
          clearPhotoPreviews(null);
          closeOpenSizePrompts(card);
          card.classList.add('is-size-prompt-open');
          setSizeHeading(card, 'SELECT A SIZE FIRST:');
          return;
        }

        // Size is selected (or product has no sizes) -> add to cart
        const variantId = card.dataset.selectedVariantId || addBtn.dataset.variantId;
        if (!variantId) return;

        const productTitle = addBtn.dataset.productTitle || CONFIG.shopName;
        const variantTitle = addBtn.dataset.variantTitle || '';
        const price = addBtn.dataset.price || '';
        const img = addBtn.dataset.img || '';

        CartDrawer.addItem(variantId, 1, { productTitle, variantTitle, price, img });

        // Reset card prompt & selection after adding
        card.classList.remove('is-size-prompt-open');
        if (hasSizes) {
          clearCardSizeSelection(card);
        }
        return;
      }

      // E. Clicking outside any open card closes its size prompt tray & resets photo previews
      const clickedCard = e.target.closest('.hbk-card');
      closeOpenSizePrompts(clickedCard);
      clearPhotoPreviews(clickedCard);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeOpenSizePrompts(null);
        clearPhotoPreviews(null);
      }
    });
  }

  // =========================================================================
  // 9. COLLECTION SORTING (AJAX GRID SWAP WITH FULL-PAGE FALLBACK)
  // =========================================================================
  function initCollectionSort() {
    const sortSelect = document.getElementById('HbkSortBy');
    if (!sortSelect) return;

    let activeSortController = null;

    sortSelect.addEventListener('change', async () => {
      const sortValue = sortSelect.value;
      if (!sortValue) return;

      const baseUrl = sortSelect.dataset.collectionUrl || window.location.pathname;
      const targetUrl = new URL(baseUrl, window.location.origin);

      // Preserve any active query params (e.g. filters/preview), reset pagination, set sort_by
      const currentParams = new URLSearchParams(window.location.search);
      currentParams.forEach((val, key) => {
        if (key !== 'page' && key !== 'sort_by') {
          targetUrl.searchParams.set(key, val);
        }
      });
      targetUrl.searchParams.set('sort_by', sortValue);

      const gridSection = document.getElementById('HbkCollectionGrid');
      const gridEl = gridSection ? gridSection.querySelector('.hbk-products-grid') : null;
      if (!gridSection || !gridEl) {
        window.location.assign(targetUrl.toString());
        return;
      }

      if (activeSortController) activeSortController.abort();
      activeSortController = new AbortController();

      gridEl.style.opacity = '0.45';
      gridEl.style.pointerEvents = 'none';
      gridEl.style.transition = 'opacity 0.18s ease';

      try {
        const res = await fetch(targetUrl.toString(), {
          signal: activeSortController.signal,
          headers: { 'X-Requested-With': 'XMLHttpRequest' }
        });
        if (!res.ok) throw new Error('Sort fetch failed');

        const htmlText = await res.text();
        const doc = new DOMParser().parseFromString(htmlText, 'text/html');
        const nextSection = doc.getElementById('HbkCollectionGrid');
        const nextGrid = nextSection ? nextSection.querySelector('.hbk-products-grid') : null;
        if (!nextGrid) throw new Error('Sorted grid not found');

        gridEl.innerHTML = nextGrid.innerHTML;

        const curPagination = gridSection.querySelector('.hbk-pagination');
        const nextPagination = nextSection.querySelector('.hbk-pagination');
        if (curPagination && nextPagination) {
          curPagination.outerHTML = nextPagination.outerHTML;
        } else if (curPagination && !nextPagination) {
          curPagination.remove();
        } else if (!curPagination && nextPagination) {
          gridEl.insertAdjacentElement('afterend', nextPagination);
        }

        // Sync wishlist heart states on newly inserted cards
        try {
          const raw = localStorage.getItem('hbk_wishlist_v1');
          const favs = new Set(raw ? JSON.parse(raw) : []);
          gridEl.querySelectorAll('.js-card-wishlist').forEach((btn) => {
            const key = btn.dataset.wishlistKey;
            if (!key) return;
            const isFav = favs.has(key);
            btn.classList.toggle('active', isFav);
            btn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
          });
        } catch (err) {}

        try {
          window.history.replaceState({}, '', targetUrl.toString());
        } catch (err) {}

        gridEl.style.opacity = '';
        gridEl.style.pointerEvents = '';
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        window.location.assign(targetUrl.toString());
      }
    });
  }

  // =========================================================================
  // 10. SMART VIEWPORT-AWARE VIDEO CONTROLLER (AUTO-PAUSE OFF-SCREEN + MUTE + FACADE)
  // =========================================================================
  function initSmartVideos() {
    const prefersReducedMotion = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const ambientVideos = Array.from(document.querySelectorAll('.js-hbk-ambient-video'));

    function isVideoVisible(vid) {
      return Boolean(vid && vid.offsetParent !== null);
    }

    function syncVideoPlayback(vid, inView) {
      if (!vid) return;
      if (prefersReducedMotion || !inView || !isVideoVisible(vid)) {
        try { vid.pause(); } catch (err) {}
      } else {
        vid.play().catch(() => {});
      }
    }

    if (ambientVideos.length > 0) {
      if (prefersReducedMotion) {
        ambientVideos.forEach(v => { try { v.pause(); } catch (err) {} });
      } else if ('IntersectionObserver' in window) {
        const inViewSet = new Set();
        const observer = new IntersectionObserver((entries) => {
          entries.forEach(entry => {
            const vid = entry.target;
            if (entry.isIntersecting) {
              inViewSet.add(vid);
            } else {
              inViewSet.delete(vid);
            }
            syncVideoPlayback(vid, entry.isIntersecting);
          });
        }, { threshold: 0.2 });

        ambientVideos.forEach(vid => observer.observe(vid));

        let resizeTimer = null;
        window.addEventListener('resize', () => {
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(() => {
            ambientVideos.forEach(vid => syncVideoPlayback(vid, inViewSet.has(vid)));
          }, 150);
        });
      }
    }

    // Mute / Unmute toggles & Click-to-Play Facades via delegation
    document.addEventListener('click', (e) => {
      const muteBtn = e.target.closest('.js-video-mute-toggle');
      if (muteBtn) {
        e.preventDefault();
        e.stopPropagation();
        const container = muteBtn.closest('.js-video-container');
        if (!container) return;
        const videos = Array.from(container.querySelectorAll('video'));
        const activeVideo = videos.find(v => isVideoVisible(v)) || videos[0];
        if (!activeVideo) return;

        const nextMuted = !activeVideo.muted;
        videos.forEach(v => { v.muted = nextMuted; });
        muteBtn.classList.toggle('is-unmuted', !nextMuted);
        muteBtn.setAttribute('aria-pressed', !nextMuted ? 'true' : 'false');
        muteBtn.setAttribute('aria-label', !nextMuted ? 'Mute video' : 'Unmute video');

        if (!nextMuted) {
          activeVideo.play().catch(() => {});
        }
        return;
      }

      const facadeBtn = e.target.closest('.js-video-facade');
      if (facadeBtn) {
        e.preventDefault();
        const container = facadeBtn.closest('.js-video-container');
        if (!container) return;
        const tpl = container.querySelector('.js-video-facade-template');
        if (!tpl || !tpl.content) return;
        const fragment = tpl.content.cloneNode(true);
        facadeBtn.remove();
        container.appendChild(fragment);
        const mountedVid = container.querySelector('video');
        if (mountedVid) {
          mountedVid.play().catch(() => {});
        }
      }
    });
  }

  // --- Initialize on DOM Ready ---
  document.addEventListener('DOMContentLoaded', () => {
    initZipperIntro();
    initEvents();
    initProductCards();
    initCollectionSort();
    initSmartVideos();
    const pdpGallery = initPdpGallery();
    initProductOptions(pdpGallery);
    initPredictiveSearch();
    initCountdown();
    CartDrawer.refresh();
    enforceAntiCollision();
    window.addEventListener('resize', enforceAntiCollision);
  });

})();
