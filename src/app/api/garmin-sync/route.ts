import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

// El user_id de tu usuario en Supabase (lo sacamos de tu fila de prueba)
const USER_ID = 'a62ad7ee-4ffb-44ab-a138-f29adf0d4d10'

export async function GET() {
  try {
    const apiKey = process.env.GARMIN_PERSONAL_API_KEY
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

    if (!apiKey || !supabaseUrl || !supabaseServiceKey) {
      return NextResponse.json(
        { error: 'Faltan variables de entorno (GARMIN_PERSONAL_API_KEY o Supabase)' },
        { status: 500 }
      )
    }

    // 1. Pedir token nuevo a Garmin
    const tokenRes = await fetch(
      'https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token',
      {
        method: 'POST',
        headers: { Authorization: `ApiKey ${apiKey}` },
      }
    )
    const token = (await tokenRes.text()).trim()
    if (!token.startsWith('eyJ')) {
      return NextResponse.json(
        { error: 'Garmin no devolvió token válido', detalle: token },
        { status: 500 }
      )
    }

    // 2. Fecha de AYER en Colombia (UTC-5)
    const ahora = new Date()
    const ayer = new Date(ahora.getTime() - 24 * 60 * 60 * 1000)
    const fecha = ayer.toISOString().slice(0, 10)

    // 3. Pedir datos de sueño a Garmin
    const sleepRes = await fetch(
      `https://personal.connectapi.garmin.com/sleep-service/sleep/dailySleep?date=${fecha}`,
      { headers: { Authorization: `Bearer ${token}` } }
    )

    if (!sleepRes.ok) {
      return NextResponse.json(
        { error: 'Garmin rechazó la consulta de sueño', status: sleepRes.status, fecha },
        { status: 500 }
      )
    }

    const sleep = await sleepRes.json()

    // 4. Transformar a los campos de tu tabla garmin_daily
    const fila = {
      user_id: USER_ID,
      fecha: sleep.calendarDate,
      sueno_min: Math.round((sleep.sleepTimeSeconds ?? 0) / 60),
      sueno_score: sleep.sleepScores?.overall?.value ?? null,
      sueno_profundo_min: Math.round((sleep.deepSleepSeconds ?? 0) / 60),
      sueno_rem_min: Math.round((sleep.remSleepSeconds ?? 0) / 60),
      estres_medio: sleep.avgSleepStress ? Math.round(sleep.avgSleepStress) : null,
      body_battery_cambio: null, // Garmin no lo trae en este endpoint
      fc_reposo: sleep.avgHeartRate ? Math.round(sleep.avgHeartRate) : null,
      vfc_ms: null, // VFC viene en otro endpoint de HRV
      vfc_estado: null,
      spo2_medio: sleep.averageSpO2Value ?? null,
      respiracion_media: sleep.averageRespirationValue ?? null,
      training_readiness: null, // viene en otro endpoint
      training_status: null,
      endurance_score: null,
    }

    // 5. Guardar en Supabase (upsert por si ya existe la fecha)
    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const { error: dbError } = await supabase
      .from('garmin_daily')
      .upsert(fila, { onConflict: 'user_id,fecha' })

    if (dbError) {
      return NextResponse.json(
        { error: 'Error guardando en Supabase', detalle: dbError.message, fila },
        { status: 500 }
      )
    }

    return NextResponse.json({ ok: true, guardado: fila })
  } catch (err: any) {
    return NextResponse.json(
      { error: 'Error inesperado', detalle: String(err) },
      { status: 500 }
    )
  }
}