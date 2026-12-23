document.addEventListener('DOMContentLoaded', function () {
  var status = document.getElementById('status');
  if (!status) return;
  var user = null;
  try { user = window.localStorage.getItem('vp_user'); } catch (e) { user = null; }
  // Without --storage-state there is no signed-in user, so the page renders
  // "undefined" to the visitor — a bad-text error vibeproof must catch.
  status.textContent = user !== null ? 'Signed in as ' + user : String(undefined);
});
