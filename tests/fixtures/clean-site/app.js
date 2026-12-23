document.addEventListener('DOMContentLoaded', function () {
  var button = document.getElementById('add-note');
  var count = document.getElementById('count');
  var list = document.getElementById('notes');
  if (!button || !count || !list) return;

  var total = 0;
  button.addEventListener('click', function () {
    total += 1;
    count.textContent = total === 1 ? '1 note' : total + ' notes';
    var item = document.createElement('li');
    item.textContent = 'Note ' + total + ' — a small, real update.';
    list.appendChild(item);
  });
});
