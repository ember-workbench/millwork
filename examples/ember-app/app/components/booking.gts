// A form that codegen writes from the request body of a contract (api/booking.openapi.yaml).
// `pnpm codegen` writes `<NewBookingForm>` and the type of its model.
import Component from '@glimmer/component';
import {
  NewBookingForm,
  newBookingFormModel,
  type NewBookingFormModel,
} from 'example-ember-app/generated-forms/forms';

export interface BookingSignature {
  Args: { onSave: (booking: NewBookingFormModel) => void };
}

export default class Booking extends Component<BookingSignature> {
  booking = newBookingFormModel();

  <template><NewBookingForm @model={{this.booking}} @name="booking" @onSubmit={{@onSave}} /></template>
}
