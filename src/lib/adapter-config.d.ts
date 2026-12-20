// This file extends the AdapterConfig type from "@iobroker/types"
// with the keys of "native" in io-package.json

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /** IP address or host name of the receiver */
            IPAddress: string;
            /** Port of the web interface; the old settings page stored it as a string */
            Port: number | string;
            /** User of the web interface */
            Username: string;
            /** Password of the web interface */
            Password: string;
            /** Load the timer list; up to 1.x stored as the string "true" or "false" */
            timerliste: boolean | string;
            /** Not used any more */
            timercheck?: number;
            /** Create the states for Alexa; up to 1.x stored as the string "true" or "false" */
            Alexa: boolean | string;
            /** "true" for OpenWebif, "false" for the Dream web interface */
            Webinterface: boolean | string;
            /** Load the movie list; up to 1.x stored as the string "true" or "false" */
            movieliste: boolean | string;
            /** Polling interval in ms; the settings page stores it as a string */
            PollingInterval: number | string;
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
