-- Remove the podcast room booking feature.
-- IRREVERSIBLE: drops public.rooms and public.room_bookings with all rows
-- (customer names, phones, purposes). Export them first if they must be kept.
-- Past 'room_booking' rows in public.activity_logs are kept as audit history.
-- The btree_gist extension is left installed; other code may rely on it.

-- Dropping the table also drops its activity trigger.
drop table if exists public.room_bookings;
drop table if exists public.rooms;

drop function if exists public.create_room_booking(text, date, time, integer, text, text, text, text, text, integer, boolean, text);
drop function if exists public.get_room_booking_confirmation(text);
drop function if exists public.get_room_busy_intervals(text, timestamptz, timestamptz);
drop function if exists public.set_room_booking_status(uuid, text);
drop function if exists public.run_room_booking_housekeeping();

drop function if exists app_private.expire_room_requests();
drop function if exists app_private.remove_old_room_booking_personal_data();
drop function if exists app_private.room_request_deadline(timestamptz, timestamptz);
drop function if exists app_private.room_booking_rules();
drop function if exists app_private.log_room_booking();
