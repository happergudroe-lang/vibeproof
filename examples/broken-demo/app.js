// Intentionally buggy front-end for the vibeproof demo. Every bug here is
// something vibeproof should catch. Try fixing them and re-running!
console.error('Auth0 client id missing - falling back to anonymous mode');

document.addEventListener('DOMContentLoaded', function () {
  var plans = [{ name: 'Free' }, { name: 'Pro' }];
  var planEl = document.getElementById('plan-name');
  if (planEl) {
    // BUG: index 2 does not exist, and String(undefined) prints "undefined" to users
    planEl.textContent = String(plans[2] && plans[2].name);
  }

  var loadMore = document.getElementById('load-more');
  if (loadMore) {
    loadMore.addEventListener('click', function () {
      // BUG: window.analytics is never defined -> uncaught TypeError on click
      window.analytics.track('load_more_clicked');
    });
  }

  // BUG (on purpose): #cta "Start free trial" has no click handler at all.
  // BUG (on purpose): #upgrade "Upgrade to Pro" on pricing.html also has none.
});
