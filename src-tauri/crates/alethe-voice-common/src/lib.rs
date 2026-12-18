//! Types and light code shared by the Alethe app and its voice engine: the cloud provider list
//! and catalog, the shared HTTP client, the self-hosted server types and the wire protocol the
//! app and the engine speak over stdio.

pub mod protocol;
pub mod providers;
pub mod servers;

#[cfg(any(test, feature = "test-support"))]
pub mod testutil;
