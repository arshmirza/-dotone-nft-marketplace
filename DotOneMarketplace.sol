// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IERC2981} from "@openzeppelin/contracts/interfaces/IERC2981.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract DotOneMarketplace is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;

    uint96 public constant MAX_BPS = 10_000;
    uint96 public platformFeeBps;
    address public feeRecipient;
    uint256 private _offerNonce;
    uint256 private _listingNonce;

    struct Listing {
        address seller;
        address nftContract;
        uint256 tokenId;
        address paymentToken;
        uint256 price;
        bool active;
    }

    struct Offer {
        address buyer;
        address nftContract;
        uint256 tokenId;
        address paymentToken;
        uint256 amount;
        uint64 expiresAt;
        bool active;
    }

    mapping(bytes32 => Listing) public listings;
    mapping(bytes32 => Offer) public offers;
    mapping(address => mapping(address => uint256)) public pendingProceeds;

    event ItemListed(
        bytes32 indexed listingId,
        address indexed nftContract,
        uint256 indexed tokenId,
        address seller,
        uint256 price,
        address paymentToken
    );

    event ItemSold(
        bytes32 indexed listingId,
        address indexed buyer,
        uint256 price
    );

    event ItemCancelled(bytes32 indexed listingId);

    event OfferCreated(
        bytes32 indexed offerId,
        address indexed nftContract,
        uint256 indexed tokenId,
        address buyer,
        uint256 amount,
        address paymentToken,
        uint64 expiresAt
    );

    event OfferAccepted(
        bytes32 indexed offerId,
        address indexed seller,
        address indexed buyer,
        uint256 amount
    );

    event OfferCancelled(bytes32 indexed offerId);

    event ProceedsWithdrawn(
        address indexed account,
        address indexed paymentToken,
        uint256 amount
    );

    event PlatformFeeUpdated(uint96 feeBps, address indexed feeRecipient);

    constructor(
        address initialOwner,
        address feeRecipient_,
        uint96 platformFeeBps_
    ) Ownable(initialOwner) {
        require(feeRecipient_ != address(0), "Invalid fee recipient");
        require(platformFeeBps_ <= 2_000, "Fee too high");
        feeRecipient = feeRecipient_;
        platformFeeBps = platformFeeBps_;
    }

    function setPlatformFee(uint96 feeBps_, address feeRecipient_) external onlyOwner {
        require(feeRecipient_ != address(0), "Invalid fee recipient");
        require(feeBps_ <= 2_000, "Fee too high");
        platformFeeBps = feeBps_;
        feeRecipient = feeRecipient_;
        emit PlatformFeeUpdated(feeBps_, feeRecipient_);
    }

    function listItem(
        address nftContract,
        uint256 tokenId,
        uint256 price,
        address paymentToken
    ) external nonReentrant returns (bytes32 listingId) {
        require(price > 0, "Price must be > 0");
        IERC721 nft = IERC721(nftContract);
        require(nft.ownerOf(tokenId) == msg.sender, "Not token owner");
        require(
            nft.isApprovedForAll(msg.sender, address(this)) ||
                nft.getApproved(tokenId) == address(this),
            "Marketplace not approved"
        );

        require(nftContract.code.length > 0, "Invalid NFT contract");
        listingId = keccak256(
            abi.encode(
                block.chainid,
                address(this),
                nftContract,
                tokenId,
                msg.sender,
                ++_listingNonce
            )
        );

        listings[listingId] = Listing({
            seller: msg.sender,
            nftContract: nftContract,
            tokenId: tokenId,
            paymentToken: paymentToken,
            price: price,
            active: true
        });

        emit ItemListed(listingId, nftContract, tokenId, msg.sender, price, paymentToken);
    }

    function cancelListing(bytes32 listingId) external nonReentrant {
        Listing storage item = listings[listingId];
        require(item.active, "Not active");
        require(item.seller == msg.sender || owner() == msg.sender, "Not authorized");

        item.active = false;
        emit ItemCancelled(listingId);
    }

    function buyItem(bytes32 listingId) external payable nonReentrant {
        Listing storage item = listings[listingId];
        require(item.active, "Not active");

        IERC721 nft = IERC721(item.nftContract);
        require(nft.ownerOf(item.tokenId) == item.seller, "Seller no longer owns NFT");
        require(
            nft.isApprovedForAll(item.seller, address(this)) ||
                nft.getApproved(item.tokenId) == address(this),
            "Approval revoked"
        );

        uint256 price = item.price;
        address token = item.paymentToken;
        address seller = item.seller;

        item.active = false;

        uint256 platformFee = (price * platformFeeBps) / MAX_BPS;
        (address royaltyReceiver, uint256 royaltyAmount) = _getRoyalty(
            item.nftContract,
            item.tokenId,
            price
        );

        if (platformFee + royaltyAmount > price) {
            royaltyAmount = price > platformFee ? price - platformFee : 0;
        }
        uint256 sellerProceeds = price - platformFee - royaltyAmount;

        if (token == address(0)) {
            require(msg.value >= price, "Insufficient DOTO");
            if (platformFee > 0) pendingProceeds[feeRecipient][address(0)] += platformFee;
            if (royaltyAmount > 0 && royaltyReceiver != address(0)) {
                pendingProceeds[royaltyReceiver][address(0)] += royaltyAmount;
            } else {
                sellerProceeds += royaltyAmount;
            }
            pendingProceeds[seller][address(0)] += sellerProceeds;

            uint256 excess = msg.value - price;
            if (excess > 0) {
                (bool ok, ) = payable(msg.sender).call{value: excess}("");
                require(ok, "Refund failed");
            }
        } else {
            require(msg.value == 0, "Unexpected DOTO value");
            IERC20 erc20 = IERC20(token);
            if (platformFee > 0) erc20.safeTransferFrom(msg.sender, feeRecipient, platformFee);
            if (royaltyAmount > 0 && royaltyReceiver != address(0)) {
                erc20.safeTransferFrom(msg.sender, royaltyReceiver, royaltyAmount);
            } else {
                sellerProceeds += royaltyAmount;
            }
            erc20.safeTransferFrom(msg.sender, seller, sellerProceeds);
        }

        nft.safeTransferFrom(seller, msg.sender, item.tokenId);
        emit ItemSold(listingId, msg.sender, price);
    }

    function makeOffer(
        address nftContract,
        uint256 tokenId,
        address paymentToken,
        uint256 amount,
        uint64 durationSeconds
    ) external payable nonReentrant returns (bytes32 offerId) {
        require(nftContract.code.length > 0, "Invalid NFT contract");
        require(amount > 0, "Invalid amount");
        require(durationSeconds >= 5 minutes && durationSeconds <= 30 days, "Invalid duration");

        if (paymentToken == address(0)) {
            require(msg.value == amount, "DOTO mismatch");
        } else {
            require(msg.value == 0, "Unexpected DOTO");
            IERC20(paymentToken).safeTransferFrom(msg.sender, address(this), amount);
        }

        offerId = keccak256(
            abi.encodePacked(nftContract, tokenId, msg.sender, ++_offerNonce, block.chainid)
        );
        uint64 expiresAt = uint64(block.timestamp) + durationSeconds;

        offers[offerId] = Offer({
            buyer: msg.sender,
            nftContract: nftContract,
            tokenId: tokenId,
            paymentToken: paymentToken,
            amount: amount,
            expiresAt: expiresAt,
            active: true
        });

        emit OfferCreated(offerId, nftContract, tokenId, msg.sender, amount, paymentToken, expiresAt);
    }

    function cancelOffer(bytes32 offerId) external nonReentrant {
        Offer storage offer = offers[offerId];
        require(offer.active, "Inactive offer");
        require(offer.buyer == msg.sender || block.timestamp > offer.expiresAt, "Not authorized");

        offer.active = false;
        uint256 amount = offer.amount;
        address token = offer.paymentToken;

        address refundTo = offer.buyer;
        if (token == address(0)) {
            (bool ok, ) = payable(refundTo).call{value: amount}("");
            require(ok, "Refund failed");
        } else {
            IERC20(token).safeTransfer(refundTo, amount);
        }

        emit OfferCancelled(offerId);
    }

    function acceptOffer(bytes32 offerId) external nonReentrant {
        Offer storage offer = offers[offerId];
        require(offer.active, "Inactive offer");
        require(block.timestamp <= offer.expiresAt, "Offer expired");

        IERC721 nft = IERC721(offer.nftContract);
        require(nft.ownerOf(offer.tokenId) == msg.sender, "Not owner");
        require(
            nft.isApprovedForAll(msg.sender, address(this)) ||
                nft.getApproved(offer.tokenId) == address(this),
            "Not approved"
        );

        offer.active = false;

        uint256 amount = offer.amount;
        address token = offer.paymentToken;
        address buyer = offer.buyer;

        uint256 platformFee = (amount * platformFeeBps) / MAX_BPS;
        (address royaltyReceiver, uint256 royaltyAmount) = _getRoyalty(
            offer.nftContract,
            offer.tokenId,
            amount
        );
        if (platformFee + royaltyAmount > amount) {
            royaltyAmount = amount > platformFee ? amount - platformFee : 0;
        }
        uint256 sellerProceeds = amount - platformFee - royaltyAmount;

        if (token == address(0)) {
            if (platformFee > 0) pendingProceeds[feeRecipient][address(0)] += platformFee;
            if (royaltyAmount > 0 && royaltyReceiver != address(0)) {
                pendingProceeds[royaltyReceiver][address(0)] += royaltyAmount;
            } else {
                sellerProceeds += royaltyAmount;
            }
            pendingProceeds[msg.sender][address(0)] += sellerProceeds;
        } else {
            IERC20 erc20 = IERC20(token);
            if (platformFee > 0) erc20.safeTransfer(feeRecipient, platformFee);
            if (royaltyAmount > 0 && royaltyReceiver != address(0)) {
                erc20.safeTransfer(royaltyReceiver, royaltyAmount);
            } else {
                sellerProceeds += royaltyAmount;
            }
            erc20.safeTransfer(msg.sender, sellerProceeds);
        }

        nft.safeTransferFrom(msg.sender, buyer, offer.tokenId);
        emit OfferAccepted(offerId, msg.sender, buyer, amount);
    }

    function withdrawProceeds(address paymentToken) external nonReentrant {
        uint256 amount = pendingProceeds[msg.sender][paymentToken];
        require(amount > 0, "Nothing to withdraw");

        pendingProceeds[msg.sender][paymentToken] = 0;

        if (paymentToken == address(0)) {
            (bool ok, ) = payable(msg.sender).call{value: amount}("");
            require(ok, "DOTO transfer failed");
        } else {
            IERC20(paymentToken).safeTransfer(msg.sender, amount);
        }

        emit ProceedsWithdrawn(msg.sender, paymentToken, amount);
    }

    function _getRoyalty(
        address nftContract,
        uint256 tokenId,
        uint256 salePrice
    ) internal view returns (address receiver, uint256 amount) {
        try IERC165(nftContract).supportsInterface(type(IERC2981).interfaceId) returns (bool ok) {
            if (!ok) return (address(0), 0);
            try IERC2981(nftContract).royaltyInfo(tokenId, salePrice) returns (
                address r,
                uint256 a
            ) {
                return (r, a);
            } catch {
                return (address(0), 0);
            }
        } catch {
            return (address(0), 0);
        }
    }
}
