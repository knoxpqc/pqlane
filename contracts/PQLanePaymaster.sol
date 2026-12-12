// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {BasePaymaster} from "@account-abstraction/contracts/core/BasePaymaster.sol";
import {IEntryPoint} from "@account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "@account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {_packValidationData} from "@account-abstraction/contracts/core/Helpers.sol";
import {UserOperationLib} from "@account-abstraction/contracts/core/UserOperationLib.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/// @title PQLane verifying paymaster
/// @notice Sponsors UserOperations that an off-chain policy service has signed.
/// On-chain it only accepts PQAccount.execute calls, and only lets the PQLane
/// factory deploy new accounts. Quotas and gas caps live in the policy service.
///
/// paymasterAndData layout (v0.8):
///   [0:20]    paymaster address
///   [20:36]   paymaster verification gas limit
///   [36:52]   paymaster postOp gas limit
///   [52:58]   validUntil (uint48)
///   [58:64]   validAfter (uint48)
///   [64:129]  ECDSA signature (65 bytes) by `signer` over getHash(...)
contract PQLanePaymaster is BasePaymaster {
    using UserOperationLib for PackedUserOperation;

    uint256 private constant VALID_TIMESTAMP_OFFSET = PAYMASTER_DATA_OFFSET; // 52
    uint256 private constant SIGNATURE_OFFSET = VALID_TIMESTAMP_OFFSET + 12; // 64
    uint256 private constant SIG_VALIDATION_FAILED = 1;

    /// PQAccount.execute(address,uint256)
    bytes4 private constant EXECUTE_SELECTOR = bytes4(keccak256("execute(address,uint256)"));

    address public immutable signer;
    address public immutable factory;

    error BadPaymasterData();

    constructor(IEntryPoint entryPoint_, address signer_, address factory_) BasePaymaster(entryPoint_) {
        signer = signer_;
        factory = factory_;
    }

    function getHash(PackedUserOperation calldata userOp, uint48 validUntil, uint48 validAfter)
        public view returns (bytes32)
    {
        return keccak256(
            abi.encode(
                userOp.sender,
                userOp.nonce,
                keccak256(userOp.initCode),
                keccak256(userOp.callData),
                userOp.accountGasLimits,
                bytes32(userOp.paymasterAndData[PAYMASTER_VALIDATION_GAS_OFFSET:PAYMASTER_DATA_OFFSET]),
                userOp.preVerificationGas,
                userOp.gasFees,
                block.chainid,
                address(this),
                validUntil,
                validAfter
            )
        );
    }

    function parsePaymasterAndData(bytes calldata paymasterAndData)
        public pure returns (uint48 validUntil, uint48 validAfter, bytes calldata signature)
    {
        if (paymasterAndData.length != SIGNATURE_OFFSET + 65) revert BadPaymasterData();
        validUntil = uint48(bytes6(paymasterAndData[VALID_TIMESTAMP_OFFSET:VALID_TIMESTAMP_OFFSET + 6]));
        validAfter = uint48(bytes6(paymasterAndData[VALID_TIMESTAMP_OFFSET + 6:SIGNATURE_OFFSET]));
        signature = paymasterAndData[SIGNATURE_OFFSET:];
    }

    function _validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32, uint256)
        internal view override returns (bytes memory context, uint256 validationData)
    {
        (uint48 validUntil, uint48 validAfter, bytes calldata signature) =
            parsePaymasterAndData(userOp.paymasterAndData);

        // Policy that holds even if the signer key leaks.
        if (userOp.callData.length < 4 || bytes4(userOp.callData[:4]) != EXECUTE_SELECTOR) {
            return ("", _packValidationData(true, validUntil, validAfter));
        }
        if (userOp.initCode.length != 0 && address(bytes20(userOp.initCode[:20])) != factory) {
            return ("", _packValidationData(true, validUntil, validAfter));
        }

        bytes32 hash = MessageHashUtils.toEthSignedMessageHash(getHash(userOp, validUntil, validAfter));
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(hash, signature);
        bool bad = err != ECDSA.RecoverError.NoError || recovered != signer;
        return ("", _packValidationData(bad, validUntil, validAfter));
    }
}
