'use strict';
// Existing regression tests use their own team names. This preload is test-only;
// test/reg.dropdown.test.js runs the server with the actual production list.
const list = require('../reg/team-list.json');
list.push(
  'Rohidas Royals', 'Second Eleven', 'No Shot Team', 'Fake Image', 'Too Big',
  'No Rules Team', 'No Rules Team 2', 'No Rules Team 3', 'Few Players',
  'Late Team', 'After Restart', 'Rate Team a', 'Rate Team b', 'Rate Team c',
  'Rate Team d', 'Rate Team e', 'Ghatkopar Strikers',
  'Fake Shot android-chrome', 'Pay Later android-chrome',
  'Fake Shot iphone-safari', 'Pay Later iphone-safari',
  'Fake Shot iphone-webkit', 'Pay Later iphone-webkit',
  'Fake Shot ios-webkit', 'Pay Later ios-webkit'
);
