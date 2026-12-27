// Generated forms with each kind of group that can be empty, and each kind of allowed value.
// The JSON that a form saves goes back to the contract itself: api/stay.openapi.json.
import type { ComponentLike } from '@glint/template';
import { module, test } from 'qunit';
import { setupRenderingTest } from 'ember-qunit';
import { set } from '@ember/object';
import { render, settled } from '@ember/test-helpers';
import { jsonSchema } from '@ember-formwright/json-schema';
import {
  CheckboxGroupHarness,
  CheckboxHarness,
  InputHarness,
  NumberHarness,
  RadioHarness,
  SchemaFormHarness,
  SelectHarness,
} from '@ember-formwright/test-support';
import contract from '../../api/stay.openapi.json';
import {
  BillForm,
  ChoicesForm,
  GuestForm,
  NewStayForm,
  PartyForm,
  RideForm,
  TripForm,
  billFormModel,
  choicesFormModel,
  guestFormModel,
  newStayFormModel,
  partyFormModel,
  rideFormModel,
  tripFormModel,
} from 'example-ember-app/generated-stay/forms';

class StayFormHarness extends SchemaFormHarness {
  static override formName = 'stay';

  input = (path: string) => this.field(path, InputHarness);
  number = (path: string) => this.field(path, NumberHarness);
  choice = (path: string) => this.field(path, SelectHarness);
  radio = (path: string) => this.field(path, RadioHarness);
  checkbox = (path: string) => this.field(path, CheckboxHarness);
}

type TypeName = keyof typeof contract.components.schemas;
type FormOf<M> = ComponentLike<{
  Args: { model: M; name?: string; onSubmit?: (model: M) => unknown };
}>;

/** The messages of the contract for a JSON. */
async function problemsOf(name: TypeName, json: unknown): Promise<string[]> {
  const schema = { $ref: `#/components/schemas/${name}`, components: contract.components };
  const { issues } = await jsonSchema(schema)['~standard'].validate(json);
  return (issues ?? []).map((issue) => `${issue.path?.join('.')}: ${issue.message}`);
}

module('Integration | a form with groups that can be empty', function (hooks) {
  setupRenderingTest(hooks);

  /** The server saves a form. A test can change the form in this time. */
  type Server = (ui: StayFormHarness) => Promise<unknown> | undefined;

  /** Renders a form. `submit` gives the JSON that it saves, or `undefined`. */
  async function setup<M>(Form: FormOf<M>, name: TypeName, model: M, server?: Server) {
    const saved: M[] = [];
    const ui = new StayFormHarness();
    const save = (json: M) => {
      saved.push(structuredClone(json));
      return server?.(ui);
    };
    const page = { model };
    await render(<template><Form @model={{page.model}} @name="stay" @onSubmit={{save}} /></template>);
    /** The app gives the form a new model. */
    const replace = async (next: M) => {
      set(page, 'model', next);
      await settled();
    };
    const submit = async () => {
      saved.length = 0;
      await ui.submit();
      const problems = saved.length > 0 ? await problemsOf(name, saved[0]) : [];
      if (problems.length > 0) throw new Error(`the contract refuses the JSON: ${problems.join()}`);
      return saved[0];
    };
    return { ui, submit, replace };
  }

  const home = { city: 'Toronto', country: 'CA' } as const;

  test('an optional group: it is not in the JSON until a field has a value', async function (assert) {
    const { ui, submit } = await setup(NewStayForm, 'NewStay', newStayFormModel());
    assert.strictEqual(await submit(), undefined);
    await ui.input('home.city').read('isInvalid').should.be.true();
    await ui.input('home.city').read('isRequired').should.be.true();
    await ui.input('invoice.city').read('isInvalid').should.be.false();
    await ui.input('invoice.city').read('isRequired').should.be.false();

    await ui.input('home.city').fillIn('Toronto');
    await ui.radio('home.country').select('CA');
    assert.deepEqual(await submit(), { home });

    await ui.input('invoice.city').fillIn('Paris');
    assert.strictEqual(await submit(), undefined);
    await ui.choice('invoice.country').read('isInvalid').should.be.true();
    await ui.choice('invoice.country').select('US');
    assert.deepEqual(await submit(), { home, invoice: { city: 'Paris', country: 'US' } });
  });

  test('an optional group: a person can clear it again', async function (assert) {
    const invoice = { city: 'Paris', country: 'US', floor: 3 } as const;
    const { ui, submit } = await setup(NewStayForm, 'NewStay', { home: { ...home }, invoice });
    assert.deepEqual(await submit(), { home, invoice });
    await ui.number('invoice.floor').fillIn('');
    assert.deepEqual(await submit(), { home, invoice: { city: 'Paris', country: 'US' } });
    await ui.input('invoice.city').fillIn('');
    assert.strictEqual(await submit(), undefined);
    await ui.input('invoice.city').read('isInvalid').should.be.true();
    await ui.choice('invoice.country').select('');
    assert.deepEqual(await submit(), { home });
  });

  test('a group in a group that can be null: each one can be empty', async function (assert) {
    const { ui, submit } = await setup(GuestForm, 'Guest', guestFormModel());
    assert.deepEqual(await submit(), { visa: null });
    await ui.checkbox('visa.urgent').check();
    assert.strictEqual(await submit(), undefined);
    await ui.input('visa.number').read('isInvalid').should.be.true();
    await ui.input('visa.issuer.city').read('isInvalid').should.be.false();
    await ui.input('visa.number').fillIn('V-100');
    assert.deepEqual(await submit(), { visa: { number: 'V-100', urgent: true } });

    await ui.input('visa.issuer.city').fillIn('Ottawa');
    assert.strictEqual(await submit(), undefined);
    await ui.number('visa.issuer.office').fillIn('7');
    const issuer = { city: 'Ottawa', office: 7 };
    assert.deepEqual(await submit(), { visa: { number: 'V-100', urgent: true, issuer } });

    await ui.input('visa.issuer.city').fillIn('');
    await ui.number('visa.issuer.office').fillIn('');
    await ui.input('visa.number').fillIn('');
    await ui.checkbox('visa.urgent').uncheck();
    assert.deepEqual(await submit(), { visa: null });
  });

  test('a default does not fill a group, and another value does', async function (assert) {
    const { ui, submit } = await setup(GuestForm, 'Guest', guestFormModel());
    await ui.choice('contact.language').read('value').should.equal('en');
    await ui.choice('contact.language').select('fr');
    await ui.choice('contact.language').select('en');
    assert.deepEqual(await submit(), { visa: null });
    await ui.choice('contact.language').select('fr');
    assert.deepEqual(await submit(), { visa: null, contact: { language: 'fr' } });
    // Now the server has "fr", so the default is a change.
    await ui.choice('contact.language').select('en');
    assert.deepEqual(await submit(), { visa: null, contact: { language: 'en' } });
  });

  test('null from the server shows an empty group, and null goes back', async function (assert) {
    const guest = { visa: null, contact: null };
    const { ui, submit } = await setup(GuestForm, 'Guest', { ...guest });
    await ui.input('visa.number').read('value').should.equal('');
    assert.deepEqual(await submit(), guest);
  });

  test('data from the server that looks empty does not change', async function (assert) {
    for (const contact of [{ news: false }, { consent: true as const }]) {
      const guest = { visa: null, contact };
      const { submit } = await setup(GuestForm, 'Guest', structuredClone(guest));
      assert.deepEqual(await submit(), guest);
    }
  });

  test('a group from the server with empty values does not change, with no edit', async function (assert) {
    for (const prefs of [{}, { nickname: '' }, { days: [] }, { nickname: '', days: [] }]) {
      const stay = { home, prefs };
      const { submit } = await setup(NewStayForm, 'NewStay', structuredClone(stay));
      assert.deepEqual(await submit(), stay);
    }
  });

  test('a group from the server that a person clears goes back empty, or as null', async function (assert) {
    const stay = { home: { ...home }, prefs: { nickname: 'Jo', days: ['sat' as const] } };
    const form = await setup(NewStayForm, 'NewStay', stay);
    await form.ui.input('prefs.nickname').fillIn('');
    await form.ui.field('prefs.days', CheckboxGroupHarness).toggle('sat');
    assert.deepEqual(await form.submit(), { home, prefs: { nickname: '', days: [] } });

    const guest = { visa: null, contact: { phone: '555-0100' } };
    const { ui, submit } = await setup(GuestForm, 'Guest', guest);
    await ui.input('contact.phone').fillIn('');
    assert.deepEqual(await submit(), { visa: null, contact: null });
  });

  test('a person picks false from a list: it is in the JSON', async function (assert) {
    const { ui, submit } = await setup(GuestForm, 'Guest', guestFormModel());
    await ui.choice('contact.calls').select('false');
    assert.deepEqual(await submit(), { visa: null, contact: { language: 'en', calls: false } });
  });

  test('a form that stays open: a group that it saved, and a person cleared, is null', async function (assert) {
    const { ui, submit } = await setup(GuestForm, 'Guest', guestFormModel());
    await ui.choice('contact.language').select('');
    await ui.input('contact.phone').fillIn('555-0100');
    assert.deepEqual(await submit(), { visa: null, contact: { phone: '555-0100' } });
    await ui.input('contact.phone').fillIn('');
    assert.deepEqual(await submit(), { visa: null, contact: null });
  });

  test('a list row can have an empty group, and an empty row still counts', async function (assert) {
    const { ui, submit } = await setup(PartyForm, 'Party', partyFormModel());
    assert.deepEqual(await submit(), { companions: [], requests: [], deposit: null });
    await ui.list('companions').add();
    assert.strictEqual(await submit(), undefined);
    await ui.input('companions.0.name').read('isInvalid').should.be.true();
    await ui.input('companions.0.name').fillIn('Bo');
    await ui.list('companions').add();
    await ui.input('companions.1.name').fillIn('Cy');
    await ui.input('companions.1.pass.city').fillIn('Lyon');
    assert.strictEqual(await submit(), undefined);
    await ui.number('companions.1.pass.office').read('isInvalid').should.be.true();
    await ui.number('companions.1.pass.office').fillIn('2');
    const pass = { city: 'Lyon', office: 2 };
    const companions = [{ name: 'Bo' }, { name: 'Cy', pass }];
    assert.deepEqual(await submit(), { companions, requests: [], deposit: null });
  });

  test('a list and a money value can be null', async function (assert) {
    const party = { companions: [], requests: null, deposit: null };
    const { ui, submit } = await setup(PartyForm, 'Party', { ...party });
    assert.deepEqual(await submit(), party);
    await ui.list('requests').add();
    await ui.input('requests.0.text').fillIn('A quiet room');
    await ui.radio('requests.0.priority').select('2');
    await ui.number('deposit.amount').fillIn('50');
    assert.strictEqual(await submit(), undefined);
    await ui.input('deposit.currency').fillIn('CAD');
    const deposit = { amount: 50, currency: 'CAD' };
    const requests = [{ text: 'A quiet room', priority: 2 as const }];
    assert.deepEqual(await submit(), { companions: [], requests, deposit });
  });

  test('a union can be empty, and a branch that a person picks has its rules', async function (assert) {
    const { ui, submit } = await setup(BillForm, 'Bill', billFormModel());
    assert.deepEqual(await submit(), { transfer: null });
    await ui.radio('payment.type').select('card');
    await ui.radio('transfer.type').select('taxi');
    assert.strictEqual(await submit(), undefined);
    await ui.input('payment.last4').read('isInvalid').should.be.true();
    await ui.input('payment.last4').fillIn('4242');
    await ui.radio('transfer.seats').select('4');
    const payment = { type: 'card', last4: '4242' } as const;
    assert.deepEqual(await submit(), { payment, transfer: { type: 'taxi', seats: 4 } });
  });

  test('a rule can require a group: then its fields show the errors', async function (assert) {
    const { ui, submit } = await setup(BillForm, 'Bill', billFormModel());
    await ui.input('taxNumber').fillIn('T-1');
    assert.strictEqual(await submit(), undefined);
    await ui.input('employer.company').read('isInvalid').should.be.true();
    await ui.input('employer.office.city').read('isInvalid').should.be.true();
    await ui.input('taxNumber').fillIn('');
    assert.deepEqual(await submit(), { transfer: null });
  });

  test('each choice saves the value of the contract with its type', async function (assert) {
    const { ui, submit } = await setup(ChoicesForm, 'Choices', choicesFormModel());
    await ui.radio('floor').select('2');
    await ui.checkbox('terms').check();
    const least = { floor: 2, version: 2, terms: true } as const;
    assert.deepEqual(await submit(), least);
    await ui.choice('beds').select('6');
    await ui.choice('discount').select('0.25');
    await ui.choice('view').select('sea');
    await ui.radio('late').select('true');
    await ui.field('nights', CheckboxGroupHarness).select(['5', '7']);
    assert.deepEqual(await submit(), {
      ...least,
      beds: 6,
      discount: 0.25,
      view: 'sea',
      late: true,
      nights: [5, 7],
    });
    await ui.choice('beds').select('');
    await ui.choice('discount').select('');
    const late = { late: true, nights: [5, 7], view: 'sea' };
    assert.deepEqual(await submit(), { ...least, ...late, discount: null } as unknown);
  });

  test('a value that is not in the list, and a checkbox that must be on, stop the save', async function (assert) {
    const choices = JSON.parse('{ "floor": 7, "beds": "2", "version": 2, "terms": false }');
    const { ui, submit } = await setup(ChoicesForm, 'Choices', choices);
    assert.strictEqual(await submit(), undefined);
    await ui.radio('floor').read('isInvalid').should.be.true();
    await ui.choice('beds').read('isInvalid').should.be.true();
    await ui.checkbox('terms').read('isInvalid').should.be.true();
    await ui.checkbox('terms').read('isRequired').should.be.true();
  });

  test('a person writes in an empty group while a save runs: the next save has it', async function (assert) {
    let isFirst = true;
    // The harness waits for the save, so the server does not wait for the harness.
    const server = (ui: StayFormHarness) => {
      if (isFirst) void ui.input('stay.city').fillIn('Paris');
      isFirst = false;
      return new Promise((resolve) => setTimeout(resolve, 100));
    };
    const { ui, submit } = await setup(TripForm, 'Trip', tripFormModel(), server);
    await ui.input('title').fillIn('Summer');
    const trip = { title: 'Summer', purpose: null, bags: [] };
    assert.deepEqual(await submit(), trip);
    await ui.input('stay.city').read('value').should.equal('Paris');
    assert.strictEqual(await submit(), undefined);
    await ui.choice('stay.country').select('US');
    assert.deepEqual(await submit(), { ...trip, stay: { city: 'Paris', country: 'US' } });
  });

  test('a default of a new list row that a person turns off or clears', async function (assert) {
    const { ui, submit } = await setup(TripForm, 'Trip', tripFormModel());
    await ui.list('bags').add();
    await ui.list('bags').add();
    await ui.checkbox('bags.1.fragile').uncheck();
    await ui.input('bags.1.unit').fillIn('');
    const bags = [
      { fragile: true, unit: 'kg' },
      { fragile: false, unit: '' },
    ];
    assert.deepEqual(await submit(), { purpose: null, bags });
  });

  test('a constant or null: null from the server stays, and a person picks the value', async function (assert) {
    const { ui, submit } = await setup(TripForm, 'Trip', { purpose: null, bags: [] });
    assert.deepEqual(await submit(), { purpose: null, bags: [] });
    await ui.choice('purpose').select('work');
    assert.deepEqual(await submit(), { purpose: 'work', bags: [] });
    await ui.choice('purpose').select('');
    assert.deepEqual(await submit(), { purpose: null, bags: [] });
  });

  test('the app writes a value into the open model, and a person clears it', async function (assert) {
    const model = tripFormModel();
    const { ui, submit } = await setup(TripForm, 'Trip', model);
    set(model, 'title', 'Summer');
    set(model, 'stay', { city: 'Paris', country: 'US' });
    assert.deepEqual(await submit(), {
      title: 'Summer',
      purpose: null,
      bags: [],
      stay: { city: 'Paris', country: 'US' },
    });
    await ui.input('title').fillIn('');
    await ui.input('stay.city').fillIn('');
    await ui.choice('stay.country').select('');
    assert.deepEqual(await submit(), { title: '', purpose: null, bags: [] });
  });

  test('an optional checkbox that must be on: a person can take back a tick', async function (assert) {
    const { ui, submit } = await setup(TripForm, 'Trip', tripFormModel());
    const trip = { purpose: null, bags: [] };
    await ui.checkbox('news').check();
    await ui.checkbox('news').uncheck();
    assert.deepEqual(await submit(), trip);
    assert.deepEqual(await submit(), trip, 'the next save is the same');
    await ui.checkbox('news').check();
    assert.deepEqual(await submit(), { ...trip, news: true });
    await ui.checkbox('news').uncheck();
    assert.strictEqual(await submit(), undefined, 'the server has "on", and no JSON says "off"');
    await ui.checkbox('news').read('isInvalid').should.be.true();
  });

  test('a new model with no object for a union does not stop the page', async function (assert) {
    const bill = await setup(BillForm, 'Bill', billFormModel());
    await bill.ui.radio('payment.type').select('card');
    await bill.ui.input('payment.last4').fillIn('4242');
    await bill.replace(billFormModel());
    assert.deepEqual(await bill.submit(), { transfer: null });
    await bill.ui.radio('transfer.type').select('bus');
    assert.deepEqual(await bill.submit(), { transfer: { type: 'bus' } });

    const ride = await setup(RideForm, 'Ride', rideFormModel());
    await ride.ui.radio('by.type').select('bus');
    await ride.replace(rideFormModel());
    assert.strictEqual(await ride.submit(), undefined);
    await ride.ui.radio('by.type').select('taxi');
    await ride.ui.radio('by.seats').select('2');
    assert.deepEqual(await ride.submit(), { by: { type: 'taxi', seats: 2 } });
  });
});
