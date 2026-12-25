import { module, test } from 'qunit';
import { setupRenderingTest } from 'ember-qunit';
import { render } from '@ember/test-helpers';
import {
  CheckboxGroupHarness,
  CheckboxHarness,
  InputHarness,
  NumberHarness,
  RadioHarness,
  SchemaFormHarness,
  SelectHarness,
} from '@ember-formwright/test-support';
import Booking from 'example-ember-app/components/booking';
import {
  ProfileForm,
  type NewBookingFormModel,
  type ProfileFormModel,
} from 'example-ember-app/generated-forms/forms';

class BookingFormHarness extends SchemaFormHarness {
  static override formName = 'booking';
}

module('Integration | a Formwright form from codegen', function (hooks) {
  setupRenderingTest(hooks);

  /** Renders the form. `saved` gets each booking that the form saves. */
  async function setup() {
    const saved: NewBookingFormModel[] = [];
    const save = (booking: NewBookingFormModel) => void saved.push(structuredClone(booking));
    await render(<template><Booking @onSave={{save}} /></template>);
    return { ui: new BookingFormHarness(), saved };
  }

  /** Gives each required field a value. */
  async function fill(ui: BookingFormHarness) {
    await ui.field('room', RadioHarness).select('double');
    await ui.field('arrival', InputHarness).fillIn('2027-01-31');
    await ui.list('guests').add();
    await ui.field('guests.0.name', InputHarness).fillIn('Ada');
    await ui.field('address.city', InputHarness).fillIn('Toronto');
    await ui.field('address.country', SelectHarness).select('CA');
    await ui.field('budget.amount', InputHarness).fillIn('400.00');
    await ui.field('budget.currency', InputHarness).fillIn('CAD');
    await ui.field('payment.type', RadioHarness).select('card');
    await ui.field('payment.last4', InputHarness).fillIn('4242');
  }

  test('a complete form saves the JSON of the contract', async function (assert) {
    const { ui, saved } = await setup();
    await fill(ui);
    await ui.field('extras', CheckboxGroupHarness).toggle('late_checkout');
    await ui.field('nights', NumberHarness).fillIn('3');
    await ui.submit();
    assert.deepEqual(saved, [
      {
        room: 'double',
        arrival: '2027-01-31',
        nights: 3,
        extras: ['late_checkout'],
        guests: [{ name: 'Ada' }],
        address: { city: 'Toronto', country: 'CA' },
        budget: { amount: '400.00', currency: 'CAD' },
        payment: { type: 'card', last4: '4242' },
        terms: false,
      },
    ]);
  });

  test('an empty form shows each error on its field, and does not save', async function (assert) {
    const { ui, saved } = await setup();
    await ui.submit();
    assert.deepEqual(saved, []);
    assert.true(ui.field('room', RadioHarness).isInvalid);
    assert.true(ui.field('address.city', InputHarness).isInvalid);
    assert.dom('[data-test-fw-list="guests"] [data-test-fw-error]').exists({ count: 1 });
  });

  test('a union shows the fields of the branch that the user picks', async function (assert) {
    const { ui, saved } = await setup();
    await fill(ui);
    await ui.field('payment.type', RadioHarness).select('invoice');
    assert.dom('[data-test-fw-field="last4"]').doesNotExist();
    await ui.field('payment.email', InputHarness).fillIn('not an email');
    await ui.submit();
    assert.true(ui.field('payment.email', InputHarness).isInvalid);
    assert.deepEqual(saved, []);
  });

  test('an if-then of a nested object changes its fields and its rules', async function (assert) {
    const { ui, saved } = await setup();
    await fill(ui);
    await ui.field('address.country', SelectHarness).select('US');
    await ui.submit();
    assert.true(ui.field('address.zip', InputHarness).isInvalid);
    await ui.field('address.zip', InputHarness).fillIn('90210');
    await ui.submit();
    assert.strictEqual(saved[0]?.address.zip, '90210');
  });

  test('an if-then of the root shows a field that only the logic has', async function (assert) {
    const { ui } = await setup();
    assert.dom('[data-test-fw-field="company"]').doesNotExist();
    await ui.field('business', CheckboxHarness).toggle();
    assert.dom('[data-test-fw-field="company"]').exists();
  });

  test('a dependent property of a list item is required when its key has a value', async function (assert) {
    const { ui, saved } = await setup();
    await fill(ui);
    await ui.field('guests.0.child', CheckboxHarness).toggle();
    await ui.submit();
    assert.true(ui.field('guests.0.age', NumberHarness).isInvalid);
    assert.deepEqual(saved, []);
  });

  test('text of the contract renders as it is', async function (assert) {
    await setup();
    assert.dom('[data-test-fw-form="booking"]').includesText('The "first" day & <night> {{x}}.');
  });

  test('a block goes in place of the submit button', async function (assert) {
    const model: ProfileFormModel = {};
    await render(
      <template>
        <ProfileForm @model={{model}} as |f|><f.Submit>Save profile</f.Submit></ProfileForm>
      </template>
    );
    assert.dom('button[type="submit"]').exists({ count: 1 }).hasText('Save profile');
  });
});
