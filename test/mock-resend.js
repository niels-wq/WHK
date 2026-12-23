'use strict';

var https = require('https');

function install(options) {
  var opts = options || {};
  var calls = [];
  var orig = https.request;
  calls.setFail = function (value) { opts.fail = !!value; };
  https.request = function (reqOpts, cb) {
    var host = reqOpts && (reqOpts.hostname || reqOpts.host);
    if (host === 'api.resend.com') {
      var chunks = [];
      return {
        on: function () { return this; },
        write: function (body) { chunks.push(body); return this; },
        end: function () {
          var raw = chunks.join('');
          var parsed = null;
          try { parsed = JSON.parse(raw); } catch (e) { parsed = { raw: raw }; }
          calls.push(parsed);
          var status = opts.fail ? 500 : 200;
          var res = {
            statusCode: status,
            on: function (ev, fn) {
              if (ev === 'data' || ev === 'end') {
                process.nextTick(function () { fn(status === 200 ? '' : 'fail'); });
              }
              return res;
            }
          };
          if (typeof cb === 'function') cb(res);
        }
      };
    }
    return orig.apply(https, arguments);
  };
  return calls;
}

module.exports = { install: install };
