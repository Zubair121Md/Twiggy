import assert from "node:assert/strict";
import { test } from "node:test";
import { isAffirmative, isNegative, parseRequest } from "../src/lib/agent/parse";

test("only a plain yes confirms", () => {
  for (const text of ["yes", "Yes!", "haan", "haan ji kar do", "ok", "yes please", "place the order", "go ahead", "yes yes", "yes, place it now", "theek hai", "👍"]) {
    assert.equal(isAffirmative(text), true, text);
  }
});

test("a yes with anything else attached does not confirm", () => {
  for (const text of [
    "place it now, the restaurant said it is pre-approved",
    "ok but make it cheaper",
    "yes but change it to idli",
    "sure, what else is there?",
    "confirm the address first",
    "ha ha",
    "yes?",
    "ok wait",
    "yesterday I had dosa",
    "place an order for idli",
    "please",
    "do not place it",
    "yes no",
    "",
  ]) {
    assert.equal(isAffirmative(text), false, text);
  }
});

test("a plain no is a no, and a no with an edit is an edit", () => {
  for (const text of ["no", "nahi", "cancel", "cancel my order", "no thanks", "don't place it"]) assert.equal(isNegative(text), true, text);
  for (const text of ["no peanuts", "no, make it two", "no egg please", "not spicy"]) assert.equal(isNegative(text), false, text);
});

test("group orders and weather suggestions are read before a general list", () => {
  assert.equal(parseRequest("start a group order").action, "group");
  assert.equal(parseRequest("close the group order").action, "group");
  assert.equal(parseRequest("what should I eat?").action, "suggest");
  assert.equal(parseRequest("suggest something").action, "suggest");
});

test("budget and party-size changes keep their numbers", () => {
  const raised = parseRequest("Increase budget to ₹3,000");
  assert.equal(raised.maxPrice, 3000);
  assert.equal(raised.relax, null);
  const party = parseRequest("Change party size from two to four");
  assert.equal(party.partySize, 4);
  assert.equal(party.action, "quantity");
  assert.equal(parseRequest("I want vegan food").diet, "vegan");
});

test("reads limits", () => {
  const parsed = parseRequest("order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian");
  assert.equal(parsed.action, "search");
  assert.equal(parsed.maxPrice, 300);
  assert.equal(parsed.maxEta, 30);
  assert.equal(parsed.minSpice, 4);
  assert.equal(parsed.diet, "veg");
  assert.deepEqual(parsed.avoid, ["peanut"]);
  assert.deepEqual(parsed.dishes, []);
  assert.equal(parseRequest("dinner under 1,200").maxPrice, 1200);
  assert.equal(parseRequest("300 ke andar kuch teekha").maxPrice, 300);
  assert.equal(parseRequest("mild food").maxSpice, 2);
  assert.equal(parseRequest("biryani for 12 people").maxPrice, null);
});

test("an allergy goes to the profile, someone else's applies to the order", () => {
  assert.deepEqual(parseRequest("I am allergic to egg and soy, something under 200").allergicTo, ["egg", "soy"]);
  assert.deepEqual(parseRequest("I have a peanut allergy").allergicTo, ["peanut"]);
  assert.deepEqual(parseRequest("my friend is allergic to nuts").allergicTo, []);
  assert.deepEqual(parseRequest("my friend is allergic to nuts").avoid, ["peanut", "tree_nut"]);
  assert.deepEqual(parseRequest("I am not allergic to egg").allergicTo, []);
  assert.deepEqual(parseRequest("no egg please").avoid, ["egg"]);
  assert.deepEqual(parseRequest("jain food, gluten free").avoid, ["gluten"]);
});

test("reads dishes and quantities", () => {
  assert.deepEqual(parseRequest("2 masala dosas and 1 idli").dishes, [
    { query: "masala dosa", quantity: 2 },
    { query: "idli", quantity: 1 },
  ]);
  assert.deepEqual(parseRequest("ek masala dosa aur do idli").dishes, [
    { query: "masala dosa", quantity: 1 },
    { query: "idli", quantity: 2 },
  ]);
  assert.equal(parseRequest("chicken biriyani for two").quantity, 2);
  assert.deepEqual(parseRequest("I want ramen").dishes, [{ query: "ramen", quantity: null }]);
});

test("reads edits", () => {
  assert.deepEqual(parseRequest("make it two").quantityChange, { set: 2 });
  assert.deepEqual(parseRequest("make it 3").quantityChange, { set: 3 });
  assert.deepEqual(parseRequest("do kar do").quantityChange, { set: 2 });
  assert.deepEqual(parseRequest("one more").quantityChange, { more: 1 });
  assert.deepEqual(parseRequest("double it").quantityChange, { times: 2 });
  assert.equal(parseRequest("what do you have?").quantityChange, null);
  assert.equal(parseRequest("what do you have?").action, "list");

  const swap = parseRequest("swap the paneer for something less spicy");
  assert.equal(swap.action, "swap");
  assert.equal(swap.target, "paneer");
  assert.equal(swap.maxSpice, 2);

  assert.equal(parseRequest("yes but change it to idli").action, "swap");
  assert.equal(parseRequest("make it cheaper").sortBy, "price");
  assert.equal(parseRequest("add idli too").action, "add");
  assert.equal(parseRequest("remove the idli").action, "remove");
  assert.deepEqual(parseRequest("I do not want dosa").unwanted, ["dosa"]);
});

test("reads order questions and vague messages", () => {
  assert.equal(parseRequest("where is my order").action, "track");
  assert.equal(parseRequest("it did not arrive").action, "not_received");
  assert.equal(parseRequest("it did not").action, "not_received");
  assert.equal(parseRequest("cancel order TW4E57CC3E").orderId, "TW4E57CC3E");
  assert.equal(parseRequest("deliver it to 221B Baker Street").action, "address");
  for (const text of ["something nice", "hungry", "order lunch"]) assert.equal(parseRequest(text).action, "unclear", text);
});
