-- Job titles, companies and locations saved from job boards with HTML entities ("&amp;" etc.): store plain text.
-- &amp; is replaced last so "&amp;lt;" is not turned into "<".
UPDATE "Opportunity" SET
  "title" = replace(replace(replace(replace(replace("title", '&quot;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&'),
  "location" = replace(replace(replace(replace(replace("location", '&quot;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&')
WHERE "title" LIKE '%&%;%' OR "location" LIKE '%&%;%';

UPDATE "Company" SET
  "name" = replace(replace(replace(replace(replace("name", '&quot;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&')
WHERE "name" LIKE '%&%;%';
