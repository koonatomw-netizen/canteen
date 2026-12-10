-- Starting timetable as handed over by Front. Later changes are made in the app (Housekeeping > Edit schedule).
-- The Nimman(a) rooms came with start times only; each is entered as 30 minutes.
-- Skipped if a schedule already exists, so it never overwrites what Front has typed.
insert into public.housekeeping_slots (hotel, room, weekday, start_time, end_time)
select v.hotel, v.room, v.weekday, v.start_time::time, v.end_time::time
from (values
  ('4seas',   'E31',  1, '13:00', '14:00'),
  ('patitta', '202',  1, '14:00', '15:00'),
  ('patitta', '402',  3, '13:00', '14:00'),
  ('4seas',   'E11',  4, '11:00', '12:00'),
  ('nimmana', 'C511', 4, '13:30', '14:00'),
  ('nimmana', 'C711', 4, '14:00', '14:30'),
  ('nimmana', 'B506', 4, '14:30', '15:00'),
  ('patitta', '204',  5, '14:00', '15:00')
) as v(hotel, room, weekday, start_time, end_time)
where not exists (select 1 from public.housekeeping_slots);
