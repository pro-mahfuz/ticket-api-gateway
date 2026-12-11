import { FlightProvider } from
    "../core/interfaces/flight-provider.interface";

class ProviderRegistry {
    private providers =
        new Map<string, FlightProvider>();

    register(provider: FlightProvider) {
        this.providers.set(provider.name, provider);
    }

    get(name: string): FlightProvider {
        const provider = this.providers.get(name);

        if (!provider) {
            throw new Error("Provider not configured");
        }

        return provider;
    }

    getAll(): FlightProvider[] {
        return Array.from(this.providers.values());
    }
}

export const providerRegistry = new ProviderRegistry();