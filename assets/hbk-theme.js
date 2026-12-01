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

    // Add item via AJAX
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
        } else {
          // Fallback simulation for local preview mode
          this.simulateLocalAdd(extraData, quantity);
          this.open();
        }
      } catch (err) {
        // Fallback simulation for local preview mode
        this.simulateLocalAdd(extraData, quantity);
        this.open();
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

    // Core Shopify /cart/change.js updater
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
        } else {
          this.simulateLocalQtyChange(lineKey, quantity);
        }
      } catch (err) {
        this.simulateLocalQtyChange(lineKey, quantity);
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

      // 10. PDP Image Thumbnail Swap
      const thumbBtn = e.target.closest('.hbk-pdp__thumb-btn');
      if (thumbBtn) {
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

      // 11. Homepage Dynamic Product Type Filter Tabs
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
            const pType = (card.dataset.productType || '').toLowerCase();
            const text = (card.innerText || '').toLowerCase();
            if (pType === filter || text.includes(filter)) {
              card.style.display = '';
            } else {
              card.style.display = 'none';
            }
          }
        });
      }
    });

    // Handle PDP Add To Cart Form (only intercepts Add to Cart button, never Shopify Buy with Shop)
    const pdpForm = document.getElementById('HbkAddToCartForm');
    if (pdpForm) {
      pdpForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const addBtn = document.getElementById('HbkAddToCartBtn');
        if (addBtn && addBtn.disabled) return;

        const variantId = document.getElementById('HbkVariantId')?.value;
        if (!variantId) return;
        const qty = parseInt(document.getElementById('HbkPdpQty')?.value || '1', 10);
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
          img
        });
      });
    }

    // PDP Quantity Buttons
    document.querySelectorAll('.js-pdp-qty-change').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = document.getElementById('HbkPdpQty');
        if (!input) return;
        const delta = parseInt(btn.dataset.delta || '1', 10);
        const current = parseInt(input.value || '1', 10);
        input.value = Math.max(1, current + delta);
      });
    });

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

  // --- Dynamic Shopify Multi-Option Variant Resolver (PDP) ---
  function initProductOptions() {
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

    function applyVariant(variant) {
      if (!variant) {
        if (addBtn) {
          addBtn.disabled = true;
          addBtn.textContent = 'UNAVAILABLE';
        }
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

      if (dynCheckout) {
        dynCheckout.style.display = variant.available ? '' : 'none';
      }

      if (mainImg && variant.featured_image) {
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
      applyVariant(matched);
    });

    // Run initial availability marking
    updateOptionAvailability(getSelectedOptions());
  }

  // --- Initialize on DOM Ready ---
  document.addEventListener('DOMContentLoaded', () => {
    initEvents();
    initProductOptions();
    initPredictiveSearch();
    initCountdown();
    CartDrawer.refresh();
    enforceAntiCollision();
    window.addEventListener('resize', enforceAntiCollision);
  });

})();
