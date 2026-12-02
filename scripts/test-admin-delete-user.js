#!/usr/bin/env node
const assert = require('assert');
const { deleteAdminUserAccount } = require('../api/_lib/admin-delete-user');

assert.strictEqual(typeof deleteAdminUserAccount, 'function');

deleteAdminUserAccount({})
  .then(function () {
    assert.fail('expected missing_user');
  })
  .catch(function (e) {
    assert.strictEqual(e.code, 'missing_user');
    assert.strictEqual(e.status, 400);
    console.log('admin-delete-user validation ok');
  });
