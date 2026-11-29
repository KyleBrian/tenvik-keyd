import assert from "node:assert/strict";
import test from "node:test";
import {
  registerIdentity,
  type RegisterIdentityStore,
} from "./register";

const validInput = {
  yourName: "Aisha Njoroge",
  email: "Aisha@Example.com",
  password: "a-long-enough-secret",
  phone: "+254 712 345 009",
};

test("registration refuses an existing identity without changing its credential", async () => {
  let createCalls = 0;
  const store: RegisterIdentityStore = {
    async findIdentity(email) {
      assert.equal(email, "aisha@example.com");
      return { id: "identity-existing", email };
    },
    async createIdentity() {
      createCalls += 1;
      return { id: "unexpected", email: "aisha@example.com" };
    },
  };

  const result = await registerIdentity(validInput, store);

  assert.deepEqual(result, {
    ok: false,
    kind: "conflict",
    error: "That email is already in use. Try signing in instead.",
  });
  assert.equal(createCalls, 0);
});

test("registration creates a normalized identity with a password hash", async () => {
  const created: Parameters<RegisterIdentityStore["createIdentity"]>[0][] = [];
  const store: RegisterIdentityStore = {
    async findIdentity(email) {
      assert.equal(email, "aisha@example.com");
      return null;
    },
    async createIdentity(data) {
      created.push(data);
      return { id: "identity-new", email: data.email };
    },
  };

  const result = await registerIdentity(validInput, store);

  assert.deepEqual(result, {
    ok: true,
    identityId: "identity-new",
    email: "aisha@example.com",
  });
  assert.equal(created.length, 1);
  assert.equal(created[0]?.email, "aisha@example.com");
  assert.equal(created[0]?.phone, "254712345009");
  assert.match(created[0]?.passwordHash ?? "", /^scrypt\$/);
});
