import { createContext, useContext } from 'react'

/**
 * Läuft die Darstellung für die Druckansicht (Backup-PDF)? Dann gibt es keine Links, keine Vorschau und keinen Player:
 * Datei-Karten und Videos erscheinen als Karte mit Name und Art.
 */
export const DruckModus = createContext(false)

export const useDruckModus = () => useContext(DruckModus)
