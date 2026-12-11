# Appointment timezone policy

Weekly working hours are doctor-local wall times from `DoctorAvailability`. The date query identifies a day in the doctor's account IANA timezone. The viewer's timezone controls display. History's today filter uses the participant's own zone. The API returns absolute UTC instants and a local start including its UTC offset and zone.

The calendar intersects enabled weekly windows with real instants on each side of an offset transition. It merges adjacent working periods and steps through them by the doctor's configured session duration. A spring gap contributes no elapsed working time. Both occurrences of a repeated autumn hour can be shown with distinct offsets. Duration is elapsed minutes. Slots fit entirely inside working time. The database permits 15, 30 or 45 minutes.

Booking and move requests use a timestamp with Z or an explicit offset and up to three fractional digits. Storage uses PostgreSQL timestamptz. Interval overlap uses half-open boundaries. The lookup includes bookings that began up to 45 minutes before local midnight. Past instants and the current instant cannot be booked. Schedule exceptions, additional buffers and advance-booking limits await product requirements.
