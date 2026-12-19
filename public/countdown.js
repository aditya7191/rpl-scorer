/* RPL Season 7 live reverse countdown: Saturday 9 January 2027, 8:00 AM IST (timezone-independent) */
(function () {
  var TARGET = Date.UTC(2027, 0, 9, 2, 30, 0); // = 2027-01-09T08:00:00+05:30
  var root = document.getElementById('rplCountdown');
  if (!root) return;
  var $ = function (id) { return document.getElementById(id); };
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var timer = null;
  function tick() {
    var diff = TARGET - Date.now();
    if (diff <= 0) {
      $('cdRun').classList.add('hide');
      var live = root.querySelector('.cd-live'); if (live) live.classList.add('hide');
      $('cdDone').classList.remove('hide');
      if (timer) clearInterval(timer);
      return;
    }
    var t = Math.floor(diff / 1000);
    $('cdDays').textContent = pad(Math.floor(t / 86400));
    $('cdHrs').textContent = pad(Math.floor(t / 3600) % 24);
    $('cdMin').textContent = pad(Math.floor(t / 60) % 60);
    $('cdSec').textContent = pad(t % 60);
  }
  tick();
  timer = setInterval(tick, 1000);
})();
