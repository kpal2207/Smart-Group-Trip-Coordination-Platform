import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getNextStopWeather } from '../api/itinerary';

export default function NextStopWeather({ tripId, userId, stop }) {
  const [requested, setRequested] = useState(false);
  const query = useQuery({
    queryKey: ['trip-weather', tripId, userId, stop.id, stop.stop_date], enabled: requested,
    queryFn: ({ signal }) => getNextStopWeather(tripId, { signal }).then(({ data }) => data),
    staleTime: 15 * 60_000, retry: false,
  });
  const result = query.data;
  const forecast = result?.status === 'available' && result.stop_id === stop.id && result.date === stop.stop_date;
  const details = forecast && [result.low_c != null && result.high_c != null && `${result.low_c}–${result.high_c} °C`,
    result.rain_chance != null && `${result.rain_chance}% chance of rain`].filter(Boolean).join(' · ');
  return <div className="trip-planner-weather">
    {!requested && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRequested(true)}>Check next-stop weather</button>}
    {requested && <p role="status">{query.isPending ? 'Checking weather…' : details || (result?.status === 'outside_forecast'
      ? 'This stop is outside the forecast window.' : 'Forecast unavailable.')}</p>}
    {forecast && details && <small>Weather data by <a href="https://open-meteo.com/">Open-Meteo</a></small>}
  </div>;
}
