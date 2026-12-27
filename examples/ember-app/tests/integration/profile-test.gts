// A generated form over a contract as FastAPI writes it: a value that can be null is an `anyOf`,
// and a named value is a `$ref`. The rules of these values are in the form and in its controls.
import { module, test } from 'qunit';
import { setupRenderingTest } from 'ember-qunit';
import { render } from '@ember/test-helpers';
import {
  CheckboxHarness,
  InputHarness,
  NumberHarness,
  SchemaFormHarness,
} from '@ember-formwright/test-support';
import {
  NewProfileForm,
  newProfileFormModel,
  type NewProfileFormModel,
} from 'example-ember-app/generated-profile/forms';

class ProfileFormHarness extends SchemaFormHarness {
  static override formName = 'profile';

  text = (path: string) => this.field(path, InputHarness);
  number = (path: string) => this.field(path, NumberHarness);
  checkbox = (path: string) => this.field(path, CheckboxHarness);
}

module('Integration | a form with the rules of plain values', function (hooks) {
  setupRenderingTest(hooks);

  /** Renders the form. `submit` gives the JSON that it saves, or `undefined`. */
  async function setup(model: NewProfileFormModel) {
    const saved: NewProfileFormModel[] = [];
    const save = (json: NewProfileFormModel) => void saved.push(structuredClone(json));
    await render(
      <template><NewProfileForm @model={{model}} @name="profile" @onSubmit={{save}} /></template>
    );
    const ui = new ProfileFormHarness();
    const submit = async () => {
      saved.length = 0;
      await ui.submit();
      return saved[0];
    };
    return { ui, submit };
  }

  const start = { handle: 'jo_1', country: null };

  test('each rule of the contract counts, and the value null passes', async function (assert) {
    const { ui, submit } = await setup(newProfileFormModel());
    await ui.text('handle').fillIn('Jo');
    assert.strictEqual(await submit(), undefined);
    await ui.text('handle').read('isInvalid').should.be.true();
    await ui.text('handle').fillIn('jo_1');
    assert.deepEqual(await submit(), start);

    for (const [name, wrong, right] of [
      ['country', 'Canada', 'CA'],
      ['nickname', 'J', 'Jo'],
    ] as const) {
      await ui.text(name).fillIn(wrong);
      assert.strictEqual(await submit(), undefined, `${name}: ${wrong}`);
      await ui.text(name).read('isInvalid').should.be.true();
      await ui.text(name).fillIn(right);
    }
    for (const [name, wrong, right] of [
      ['age', '131', '130'],
      ['quota', '15', '20'],
      ['seats', '0', '1'],
    ] as const) {
      await ui.number(name).fillIn(wrong);
      assert.strictEqual(await submit(), undefined, `${name}: ${wrong}`);
      await ui.number(name).read('isInvalid').should.be.true();
      await ui.number(name).fillIn(right);
    }
    const more = { nickname: 'Jo', age: 130, quota: 20, seats: 1 };
    assert.deepEqual(await submit(), { handle: 'jo_1', country: 'CA', ...more });
  });

  test('data from the server with null goes back as it is', async function (assert) {
    const data = { ...start, nickname: null, age: null, born: null };
    const { submit } = await setup({ ...data });
    assert.deepEqual(await submit(), data);
  });

  test('a cleared value is null, or it is left out when it cannot be null', async function (assert) {
    const { ui, submit } = await setup({
      handle: 'jo_1',
      country: 'CA',
      nickname: 'Jo',
      age: 40,
      born: '1980-01-31',
      quota: 10,
      seats: 2,
    });
    for (const name of ['country', 'nickname']) await ui.text(name).fillIn('');
    for (const name of ['age', 'quota', 'seats']) await ui.number(name).fillIn('');
    assert.deepEqual(await submit(), { ...start, nickname: null, age: null, born: '1980-01-31' });
    await ui.text('handle').fillIn('');
    assert.strictEqual(await submit(), undefined);
    await ui.text('handle').read('isInvalid').should.be.true();
  });

  test('a part with logic: a number that can be null has a number control', async function (assert) {
    const { ui, submit } = await setup({ ...start });
    await ui.checkbox('newsletter').check();
    await ui.number('perMonth').fillIn('101');
    assert.strictEqual(await submit(), undefined);
    await ui.number('perMonth').fillIn('12');
    assert.deepEqual(await submit(), { ...start, newsletter: true, perMonth: 12 });
    await ui.number('perMonth').fillIn('');
    assert.deepEqual(await submit(), { ...start, newsletter: true, perMonth: null });
  });

  test('a key with the value undefined does not stop the form', async function (assert) {
    const { ui, submit } = await setup({ ...start, nickname: undefined, age: undefined });
    assert.deepEqual(await submit(), start);
    await ui.text('nickname').fillIn('Jo');
    assert.deepEqual(await submit(), { ...start, nickname: 'Jo' });
  });
});
